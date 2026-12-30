import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { traceRepositoryDataFlow } from '../src/services/dataFlowTracingService.js';
import { extractFileArchitectureSignals } from '../src/services/architectureAdapters.js';
import { parseComposeYaml, discoverInfrastructureFromCompose } from '../src/services/infrastructureDiscoveryService.js';
import { retrieveRepositoryContext } from '../src/services/repositoryContextService.js';
import { calibrateInvestigationConfidenceWithReason } from '../src/services/codeInvestigationService.js';

test('Stage E: FastAPI @router decorators never emit false django-ninja signals while real Django Ninja & Django still work', () => {
  const fastApiSignals = extractFileArchitectureSignals(
    { relativePath: 'backend/app/api/routes/items.py', extension: '.py' },
    [
      'from fastapi import APIRouter',
      'router = APIRouter(prefix="/items")',
      '@router.get("/")',
      'def read_items():',
      '    return []',
    ].join('\n'),
    { classes: [], djangoApps: [], djangoUrls: [] }
  );
  assert.equal(fastApiSignals.some((s) => s.adapter === 'django'), false, 'FastAPI file must not emit django signals');
  assert.equal(fastApiSignals.some((s) => s.metadata?.framework === 'django-ninja'), false);
  assert.ok(fastApiSignals.some((s) => s.adapter === 'fastapi'));

  const ninjaSignals = extractFileArchitectureSignals(
    { relativePath: 'api/endpoints.py', extension: '.py' },
    [
      'from ninja import Router',
      'router = Router()',
      '@router.get("/orders")',
      'def list_orders(request):',
      '    return []',
    ].join('\n'),
    { classes: [], djangoApps: [], djangoUrls: [] }
  );
  assert.ok(ninjaSignals.some((s) => s.metadata?.framework === 'django-ninja'));

  const djangoSignals = extractFileArchitectureSignals(
    { relativePath: 'proj/settings.py', extension: '.py' },
    [
      'INSTALLED_APPS = ["django.contrib.admin"]',
      'ROOT_URLCONF = "proj.urls"',
    ].join('\n'),
    { classes: [], djangoApps: [], djangoUrls: [] }
  );
  assert.ok(djangoSignals.some((s) => s.adapter === 'django' && s.role === 'app_registration'));
  assert.equal(djangoSignals.some((s) => s.metadata?.framework === 'django-ninja'), false);
});

test('Stage F: Docker Compose parser extracts services, depends_on, Traefik routes, and DB links accurately', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-infra-'));
  try {
    const compose = [
      'services:',
      '  proxy:',
      '    image: traefik:v3.7',
      '    command:',
      '      - --entrypoints.https.address=:443',
      '  db:',
      '    image: postgres:18',
      '  backend:',
      '    image: backend:latest',
      '    depends_on:',
      '      db:',
      '        condition: service_healthy',
      '    environment:',
      '      DATABASE_URL: postgresql://postgres:pw@db:5432/app',
      '    labels:',
      '      - traefik.enable=true',
      '      - traefik.http.routers.backend-http.rule=Host(`localhost`)',
      '      - traefik.http.services.backend.loadbalancer.server.port=8000',
      '  worker:',
      '    image: myapp/worker:latest',
    ].join('\n');
    await fs.writeFile(path.join(dir, 'compose.yml'), compose);
    const parsed = parseComposeYaml('compose.yml', compose);
    assert.equal(parsed.length, 4);
    assert.equal(parsed.find((s) => s.name === 'proxy')?.role, 'reverse_proxy');
    assert.equal(parsed.find((s) => s.name === 'db')?.role, 'database');
    assert.equal(parsed.find((s) => s.name === 'backend')?.traefikEnabled, true);
    assert.equal(parsed.find((s) => s.name === 'worker')?.traefikEnabled, false);

    const infra = await discoverInfrastructureFromCompose(dir, [{ relativePath: 'compose.yml' }]);
    assert.ok(infra.edges.some((e) => e.sourceService === 'backend' && e.targetService === 'db' && e.type === 'DEPENDS_ON'));
    assert.ok(infra.edges.some((e) => e.sourceService === 'backend' && e.targetService === 'db' && e.type === 'CONNECTS_TO'));
    assert.ok(infra.edges.some((e) => e.sourceService === 'proxy' && e.targetService === 'backend' && e.type === 'ROUTES_TO'));
    assert.equal(
      infra.edges.some((e) => e.sourceService === 'proxy' && e.targetService === 'worker' && e.type === 'ROUTES_TO'),
      false,
      'Traefik must not route to services without traefik.enable=true'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stage D, F, G & H: Data-Flow re-export/bind/dedup, edge dedup, Compose retrieval, Python entry point, and missing_evidence LOW calibration', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-stage-deh-'));
  try {
    await fs.mkdir(path.join(dir, 'frontend', 'src', 'client'), { recursive: true });
    await fs.mkdir(path.join(dir, 'frontend', 'src', 'components'), { recursive: true });
    await fs.mkdir(path.join(dir, 'backend', 'app'), { recursive: true });

    await fs.writeFile(
      path.join(dir, 'frontend', 'package.json'),
      JSON.stringify({ name: 'fe', dependencies: { react: '^19.0.0', axios: '^1.7.0' } })
    );
    await fs.writeFile(
      path.join(dir, 'frontend', 'src', 'utils.ts'),
      'export const handleError = function (err: Error) { return err.message; };\n'
    );
    await fs.writeFile(
      path.join(dir, 'frontend', 'src', 'client', 'sdk.gen.ts'),
      [
        'export class ItemsService {',
        '  public static createItem(options: any) {',
        '    return (options.client ?? client).post({',
        '      url: "/api/v1/items/",',
        '      ...options,',
        '    });',
        '  }',
        '}',
      ].join('\n')
    );
    await fs.writeFile(
      path.join(dir, 'frontend', 'src', 'client', 'index.ts'),
      'export { ItemsService } from "./sdk.gen";\n'
    );
    await fs.writeFile(
      path.join(dir, 'frontend', 'src', 'components', 'AddItem.tsx'),
      [
        'import { ItemsService } from "../client";',
        'import { handleError } from "../utils";',
        'export const AddItem = () => {',
        '  const submit = (data: any) => ItemsService.createItem({ body: data });',
        '  const onErr = handleError.bind(null);',
        '  return null;',
        '};',
      ].join('\n')
    );
    await fs.writeFile(
      path.join(dir, 'frontend', 'src', 'main.tsx'),
      'export const boot = true;\n'
    );
    await fs.writeFile(
      path.join(dir, 'backend', 'app', 'main.py'),
      [
        'from fastapi import FastAPI',
        'app = FastAPI()',
        '@app.post("/api/v1/items/")',
        'def create_item(body: dict):',
        '    return body',
      ].join('\n')
    );
    await fs.writeFile(
      path.join(dir, 'compose.yml'),
      'services:\n  db:\n    image: postgres:18\n  backend:\n    depends_on:\n      - db\n'
    );
    // Repeated identical calls in one file to verify CALLS dedup preserves occurrenceCount
    await fs.writeFile(
      path.join(dir, 'frontend', 'src', 'components', 'DupCalls.tsx'),
      [
        'import { handleError } from "../utils";',
        'export const Dup = () => {',
        '  handleError(new Error("1"));',
        '  handleError(new Error("2"));',
        '  handleError(new Error("3"));',
        '  return null;',
        '};',
      ].join('\n')
    );

    const discovery = await discoverRepositoryFiles(dir);
    const session = { id: 'deh-sess', name: 'demo', source: 'local', tempDir: dir, repoDir: dir, discovery };
    const result = await analyzeRepositorySession(session);
    Object.assign(session, {
      graph: result.graph,
      analysis: result.summary,
      profile: result.profile,
      parsedFiles: result.parsedFiles,
      architectureSignals: result.architectureSignals,
      crossLanguageLinks: result.crossLanguageLinks,
      restApiLinks: result.restApiLinks,
    });

    // Stage H: Both frontend/src/main.tsx and backend/app/main.py discovered as entry points
    const epPaths = (result.profile.entryPoints || []).map((e) => e.path);
    assert.ok(epPaths.includes('frontend/src/main.tsx'), `Missing frontend entry point in ${epPaths.join(', ')}`);
    assert.ok(epPaths.includes('backend/app/main.py'), `Missing backend entry point in ${epPaths.join(', ')}`);

    // Stage F: Zero duplicate (source, type, target, callerNodeId) CALLS edges & occurrenceCount retained
    const callEdges = result.graph.edges.filter((e) => e.type === 'CALLS');
    const seen = new Set();
    for (const e of callEdges) {
      const k = `${e.source}|${e.type}|${e.target}|${e.callerNodeId || ''}`;
      assert.equal(seen.has(k), false, `Duplicate CALLS edge found: ${k}`);
      seen.add(k);
    }
    const dupEdge = callEdges.find((e) => e.sourcePath === 'frontend/src/components/DupCalls.tsx');
    assert.ok(dupEdge && dupEdge.occurrenceCount === 3, 'Expected occurrenceCount=3 on merged duplicate CALLS edge');

    // Stage G: Infrastructure retrieval includes compose.yml for Docker Compose questions
    const ctx = await retrieveRepositoryContext(session, 'How does Docker Compose configure services?');
    assert.ok(ctx.sourceExcerpts.some((ex) => ex.filePath === 'compose.yml'), 'Expected compose.yml excerpt for deployment query');

    // Stage D: handleError.bind() describes binding imported function instead of export "bind"
    const trace = traceRepositoryDataFlow(session, 'frontend/src/components/AddItem.tsx');
    const allSteps = trace.paths.flatMap((p) => p.steps);
    const bindStep = allSteps.find((s) => /handleError/.test(s.symbolName) && /bind/.test(s.evidence));
    assert.ok(bindStep, 'Expected handleError.bind() step');
    assert.ok(!/resolved to export "bind"/i.test(bindStep.evidence), `Bad bind wording: ${bindStep.evidence}`);

    // Stage D: No duplicate paths for the same component
    const pathSigs = trace.paths.map((p) => p.steps.map((s) => `${s.filePath}:${s.symbolName}:${s.startLine}`).join('>'));
    assert.equal(pathSigs.length, new Set(pathSigs).size, 'Trace paths must not be duplicated');

    // Stage G: Missing-evidence-only report without runtime error calibrates LOW (never MEDIUM)
    const calib = calibrateInvestigationConfidenceWithReason({
      requestedConfidence: 'high',
      evidence: [{ filePath: 'a.py', lineStart: 1, lineEnd: 2 }],
      potentialCauses: [{ title: 'Unspecified Bug Report', kind: 'missing_evidence', filePath: null, lineStart: null }],
      executionPaths: [],
      matchedFrames: [],
      hasExplicitError: false,
      context: { repository: { summary: { analyzedFiles: 10, pendingFiles: 0 } } },
    });
    assert.equal(calib.confidence, 'low');
    assert.equal(calib.rule, 'missing_evidence_only');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
