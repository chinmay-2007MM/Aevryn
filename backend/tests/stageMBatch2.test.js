import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ingestZipRepository } from '../src/services/zipService.js';
import { ingestGithubRepository } from '../src/services/githubService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { traceRepositoryDataFlow } from '../src/services/dataFlowTracingService.js';
import { analyzeChangeImpact } from '../src/services/changeImpactService.js';

test('M-15: forged-header ZIP bomb is stopped by adm-zip maxOutputLength and mapped to 413', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-m15-test-'));
  try {
    const payload = Buffer.alloc(4 * 1024 * 1024, 0x41);
    const zip = new AdmZip();
    zip.addFile('bomb.js', payload);
    const patched = Buffer.from(zip.toBuffer());

    // Forge both local header (offset 22) and central directory header (offset +24) to claim 10 bytes
    if (patched.readUInt32LE(0) === 0x04034b50) {
      patched.writeUInt32LE(10, 22);
    }
    for (let i = 0; i < patched.length - 4; i += 1) {
      if (patched.readUInt32LE(i) === 0x02014b50) {
        patched.writeUInt32LE(10, i + 24);
      }
    }

    await assert.rejects(
      () =>
        ingestZipRepository(
          { originalname: 'forged.zip', buffer: patched },
          { maxUncompressedBytes: 64 * 1024 },
          { tempDirRoot: tempRoot }
        ),
      { code: 'ZIP_UNCOMPRESSED_LIMIT_EXCEEDED', statusCode: 413 }
    );
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('M-05: extracts exported higher-order const bindings without polluting non-exported locals', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-m05-test-'));
  try {
    await fs.writeFile(
      path.join(tempDir, 'trpc.ts'),
      [
        'export const middleware = (fn: any) => fn;',
        'export const procedure = { use: (mw: any) => procedure };',
        'export const router = (defs: any) => defs;',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'procs.ts'),
      [
        'import { middleware, procedure, router } from "./trpc";',
        'const localOnly = middleware(() => true);',
        'export const isAuthed = middleware(() => true);',
        'const authedProcedure = procedure.use(isAuthed).use(localOnly);',
        'const internalHandler = middleware(() => false);',
        'export { internalHandler as aliasedHandler };',
        'export const appRouter = router({ ok: authedProcedure });',
        'export function outerFn() {',
        '  const nestedConst = middleware(() => true);',
        '  return nestedConst;',
        '}',
        'export default authedProcedure;',
      ].join('\n'),
      'utf8'
    );

    const discovery = await discoverRepositoryFiles(tempDir);
    const session = {
      id: 'm05-session',
      name: 'm05-fixture',
      source: 'github',
      tempDir,
      discovery,
      traces: new Map(),
      impactAnalyses: new Map(),
    };
    const result = await analyzeRepositorySession(session);
    const procs = result.parsedFiles.find((p) => p.relativePath === 'procs.ts');
    assert.ok(procs);

    const fnNames = new Set(procs.functions.map((f) => f.name));
    assert.ok(fnNames.has('isAuthed'), 'named exported call_expression binding');
    assert.ok(fnNames.has('authedProcedure'), 'default exported chained call_expression binding');
    assert.ok(fnNames.has('internalHandler'), 'export { local as alias } binding');
    assert.ok(fnNames.has('appRouter'), 'named exported router(...) binding');
    assert.ok(fnNames.has('outerFn'), 'regular exported function');
    assert.ok(!fnNames.has('localOnly'), 'non-exported top-level const must NOT be added');
    assert.ok(!fnNames.has('nestedConst'), 'nested local const must NOT be added');

    session.graph = result.graph;
    session.parsedFiles = result.parsedFiles;
    const impact = analyzeChangeImpact(session, { type: 'symbol', value: 'isAuthed' });
    assert.equal(impact.disambiguationRequired, false);
    assert.equal(impact.target.label, 'isAuthed');
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('M-06: Python route handlers trace forward calls and emit resolved class EXTENDS edges', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-m06-test-'));
  try {
    await fs.mkdir(path.join(tempDir, 'app/routes'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'app/__init__.py'), '', 'utf8');
    await fs.writeFile(
      path.join(tempDir, 'app/crud.py'),
      [
        'def get_user(email):',
        '    return email',
        '',
        'def authenticate(email, password):',
        '    return get_user(email)',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'app/routes/login.py'),
      [
        'from fastapi import APIRouter',
        'from app import crud',
        'router = APIRouter()',
        '',
        '@router.post("/login")',
        'def login_handler(email, password):',
        '    return crud.authenticate(email, password)',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'app/base.py'),
      [
        'class BaseView:',
        '    pass',
        '',
        'class LocalSub(BaseView):',
        '    pass',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'app/views.py'),
      [
        'from app.base import BaseView',
        '',
        'class CustomView(BaseView):',
        '    pass',
        '',
        'class ExternalOnly(RuntimeError):',
        '    pass',
      ].join('\n'),
      'utf8'
    );

    const discovery = await discoverRepositoryFiles(tempDir);
    const session = {
      id: 'm06-session',
      name: 'm06-fixture',
      source: 'github',
      tempDir,
      discovery,
      traces: new Map(),
      impactAnalyses: new Map(),
    };
    const result = await analyzeRepositorySession(session);
    session.graph = result.graph;
    session.parsedFiles = result.parsedFiles;
    session.profile = result.profile;
    session.analysis = result.summary;
    session.restApiLinks = result.restApiLinks;
    session.resolutionContext = result.resolutionContext;

    // 1. Forward Data-Flow from route handler inside routes/ file reaches crud.authenticate -> get_user
    const trace = traceRepositoryDataFlow(session, 'app/routes/login.py:login_handler');
    assert.equal(trace.targetResolution.status, 'resolved');
    const stepSymbols = trace.paths.flatMap((p) => p.steps.map((s) => `${s.filePath}:${s.symbolName}`));
    assert.ok(stepSymbols.includes('app/crud.py:authenticate'), `got ${stepSymbols.join(', ')}`);
    assert.ok(stepSymbols.includes('app/crud.py:get_user'), `got ${stepSymbols.join(', ')}`);

    // 2. Python EXTENDS edges emitted only for resolved local/imported bases
    const extendsEdges = result.graph.edges.filter((e) => e.type === 'EXTENDS');
    assert.equal(extendsEdges.length, 2);
    assert.ok(extendsEdges.some((e) => e.source.includes(':LocalSub:') && e.target.includes(':BaseView:')));
    assert.ok(extendsEdges.some((e) => e.source.includes(':CustomView:') && e.target.includes(':BaseView:')));
    assert.ok(!extendsEdges.some((e) => e.source.includes(':ExternalOnly:')));

    // 3. Time Machine traverses resolved EXTENDS edges as verified direct dependents
    const impact = analyzeChangeImpact(session, { type: 'symbol', value: 'BaseView' });
    const directLabels = impact.directDependents.map((d) => `${d.label}:${d.certainty}`);
    assert.ok(directLabels.includes('LocalSub:verified'), `got ${directLabels.join(', ')}`);
    assert.ok(directLabels.includes('CustomView:verified'), `got ${directLabels.join(', ')}`);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('M-01: file-count limit and GitHub clone timeout provide clear scoped-analysis guidance', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-m01-test-'));
  try {
    await fs.writeFile(path.join(tempDir, 'a.js'), 'export const a = 1;\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'b.js'), 'export const b = 2;\n', 'utf8');

    await assert.rejects(
      () => discoverRepositoryFiles(tempDir, { maxFiles: 1 }),
      (err) =>
        err.code === 'FILE_COUNT_LIMIT_EXCEEDED' &&
        err.statusCode === 413 &&
        /scoped ZIP/i.test(err.message) &&
        /50 MB/.test(err.message)
    );

    await assert.rejects(
      () =>
        ingestGithubRepository('https://github.com/example/huge-monorepo', {
          fetchImpl: async () => ({ status: 200, headers: new Map() }),
          cloneImpl: async () => {
            throw new Error('block timeout expired');
          },
          tempDirRoot: tempDir,
        }),
      (err) =>
        err.code === 'GIT_CLONE_TIMEOUT' &&
        err.statusCode === 504 &&
        /scoped ZIP/i.test(err.message) &&
        /50 MB/.test(err.message)
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
