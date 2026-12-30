import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { traceRepositoryDataFlow } from '../src/services/dataFlowTracingService.js';

async function withAnalyzedFixture(files, run) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-data-flow-semantic-'));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(rootDir, ...relativePath.split('/'));
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content, 'utf8');
    }
    const discovery = await discoverRepositoryFiles(rootDir);
    const base = {
      id: `semantic-${path.basename(rootDir)}`,
      name: 'isolated semantic fixture',
      source: 'test',
      tempDir: rootDir,
      discovery,
    };
    const analysis = await analyzeRepositorySession(base);
    const session = { ...base, ...analysis, analysis };
    await run({ analysis, session });
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
}

function steps(trace) {
  return trace.paths.flatMap((item) => item.steps);
}

test('Data-Flow semantics: Mongoose model operation is confirmed from model construction evidence', async () => {
  await withAnalyzedFixture({
    'src/models/User.js': "import mongoose from 'mongoose';\nconst User = mongoose.model('User', {});\nexport default User;",
    'src/services/userService.js': "import User from '../models/User';\nexport function findUser(id) { return User.findOne({ id }); }",
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'findUser');
    const operation = steps(trace).find((step) => step.operationType === 'database_operation');
    assert.ok(operation);
    assert.equal(operation.symbolName, 'User.findOne');
    assert.equal(operation.relationType, 'DIRECT');
    assert.equal(operation.confidence, 'high');
    assert.match(operation.evidence, /mongoose.*model|model.*mongoose/i);
  });
});

test('Data-Flow semantics: aliased PostgreSQL client binding confirms a query operation', async () => {
  await withAnalyzedFixture({
    'src/db.js': "import { Pool as PgPool } from 'pg';\nexport const pool = new PgPool();",
    'src/service.js': "import { pool } from './db';\nexport function readRows() { return pool.query('SELECT id FROM records'); }",
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'readRows');
    const operation = steps(trace).find((step) => step.operationType === 'database_operation');
    assert.ok(operation);
    assert.equal(operation.relationType, 'DIRECT');
    assert.equal(operation.confidence, 'high');
    assert.match(operation.evidence, /Pool imported from pg/);
  });
});

test('Data-Flow semantics: namespace factory create call follows its helper and is not database work', async () => {
  await withAnalyzedFixture({
    'src/factory.js': 'export function create() { return { kind: "widget" }; }',
    'src/entry.js': "import * as WidgetFactory from './factory';\nexport function makeWidget() { return WidgetFactory.create(); }",
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'makeWidget');
    assert.equal(steps(trace).some((step) => step.operationType === 'database_operation'), false);
    assert.ok(steps(trace).some((step) => step.filePath === 'src/factory.js' && step.symbolName === 'create'));
  });
});

test('Data-Flow semantics: ambiguous create method remains unresolved without database evidence', async () => {
  await withAnalyzedFixture({
    'src/entry.js': 'export function build() { return UserFactory.create(); }',
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'build');
    assert.equal(steps(trace).some((step) => step.operationType === 'database_operation'), false);
    const unresolved = steps(trace).find((step) => step.relationType === 'UNRESOLVED');
    assert.ok(unresolved);
    assert.match(unresolved.evidence, /database semantics|receiver evidence/i);
    assert.equal(unresolved.filePath, 'src/entry.js');
    assert.equal(unresolved.startLine, 1);
  });
});

test('Data-Flow semantics: object and model-runtime construction do not make create a database operation', async () => {
  await withAnalyzedFixture({
    'src/runtime.js': 'export class ModelRuntime { create() { return { ready: true }; } }',
    'src/entry.js': "import { ModelRuntime } from './runtime';\nexport function launchRuntime() { const runtime = new ModelRuntime(); return runtime.create(); }",
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'launchRuntime');
    assert.equal(steps(trace).some((step) => step.operationType === 'database_operation'), false);
    assert.ok(steps(trace).some((step) => step.symbolName === 'ModelRuntime.create' || step.relationType === 'UNRESOLVED'));
  });
});

test('Data-Flow semantics: SQL text gives inferred database evidence when receiver binding is unknown', async () => {
  await withAnalyzedFixture({
    'src/entry.js': "export function readRows() { return connection.query('SELECT id FROM records'); }",
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'readRows');
    const operation = steps(trace).find((step) => step.operationType === 'database_operation');
    assert.ok(operation);
    assert.equal(operation.relationType, 'INFERRED');
    assert.equal(operation.confidence, 'medium');
    assert.match(operation.evidence, /SQL|SELECT/i);
  });
});

test('Data-Flow results: returns all valid helper paths below the configured limit', async () => {
  await withAnalyzedFixture({
    'src/helpers.js': 'export function first() { return 1; }\nexport function second() { return 2; }\nexport function third() { return 3; }',
    'src/entry.js': "import * as helpers from './helpers';\nexport function start() { helpers.first(); helpers.second(); return helpers.third(); }",
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'start', { maxPaths: 4 });
    assert.equal(trace.paths.length, 3);
    assert.equal(trace.truncation.truncated, false);
    assert.equal(trace.analysisCompleteness.repositoryDiscovery.complete, true);
  });
});

test('Data-Flow results: default five-path cap reports omitted path branches', async () => {
  const helpers = Array.from({ length: 7 }, (_item, index) =>
    `export function helper${index}() { return ${index}; }`
  ).join('\n');
  const calls = Array.from({ length: 7 }, (_item, index) => `helpers.helper${index}();`).join(' ');
  await withAnalyzedFixture({
    'src/helpers.js': helpers,
    'src/entry.js': `import * as helpers from './helpers';\nexport function start() { ${calls} }`,
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'start');
    assert.equal(trace.paths.length, 5);
    assert.equal(trace.truncation.truncated, true);
    assert.ok(trace.truncation.reasons.includes('max_paths'));
    assert.ok(trace.truncation.omittedPathBranches >= 1);
    assert.equal(trace.truncation.limits.maxPaths, 5);
  });
});

test('Data-Flow results: configured result cap is explicit and distinct from analysis completeness', async () => {
  const helpers = Array.from({ length: 4 }, (_item, index) =>
    `export function helper${index}() { return ${index}; }`
  ).join('\n');
  const calls = Array.from({ length: 4 }, (_item, index) => `helpers.helper${index}();`).join(' ');
  await withAnalyzedFixture({
    'src/helpers.js': helpers,
    'src/entry.js': `import * as helpers from './helpers';\nexport function start() { ${calls} }`,
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'start', { maxPaths: 2 });
    assert.equal(trace.paths.length, 2);
    assert.equal(trace.truncation.truncated, true);
    assert.ok(trace.truncation.reasons.includes('max_paths'));
    assert.equal(trace.truncation.limits.maxPaths, 2);
    assert.equal(trace.truncation.returnedPaths, 2);
    assert.equal(trace.analysisCompleteness.repositoryDiscovery.complete, true);
    assert.equal(trace.analysisCompleteness.fileParsing.complete, true);
    assert.equal(trace.analysisCompleteness.dependencyGraph.complete, true);
    assert.equal(trace.truncation.complete, false);
  });
});

test('Data-Flow results: candidate cap reports omitted candidates', async () => {
  await withAnalyzedFixture({
    'src/entry.js': 'function one() { return 1; }\nfunction two() { return 2; }\nfunction three() { return 3; }\nexport function processOne() { return one(); }\nexport function processTwo() { return two(); }\nexport function processThree() { return three(); }',
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'process', { maxCandidates: 1 });
    assert.equal(trace.paths.length, 1);
    assert.equal(trace.truncation.truncated, true);
    assert.ok(trace.truncation.reasons.includes('max_candidates'));
    assert.equal(trace.truncation.limits.maxCandidates, 1);
    assert.ok(trace.truncation.omittedCandidates >= 2);
  });
});

test('Data-Flow results: depth cap marks the returned path incomplete', async () => {
  await withAnalyzedFixture({
    'src/chain.js': 'function finish() { return 1; }\nfunction middle() { return finish(); }\nexport function start() { return middle(); }',
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'start', { maxDepth: 1 });
    assert.equal(trace.truncation.truncated, true);
    assert.ok(trace.truncation.reasons.includes('max_depth'));
    assert.equal(trace.truncation.limits.maxDepth, 1);
    assert.equal(trace.paths[0].complete, false);
    assert.equal(trace.paths[0].truncated, true);
  });
});

test('Data-Flow exact targets: unsupported language remains explicit and path-scoped', async () => {
  await withAnalyzedFixture({
    'src/other.ts': 'export function ChatHandler() { return "unrelated"; }',
    'server/routes.go': 'package server\nfunc ChatHandler() {}',
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'ChatHandler in server/routes.go');
    assert.equal(trace.targetResolution.status, 'unsupported');
    assert.equal(trace.targetResolution.requestedPath, 'server/routes.go');
    assert.equal(trace.paths.length, 0);
  });
});

test('Data-Flow exact targets: missing file and missing symbol stay unresolved', async () => {
  await withAnalyzedFixture({
    'src/target.ts': 'export function existing() { return 1; }',
    'src/other.ts': 'export function missingSymbol() { return 2; }',
  }, ({ session }) => {
    const missingFile = traceRepositoryDataFlow(session, 'missingSymbol in src/no-file.ts');
    assert.equal(missingFile.targetResolution.status, 'unresolved');
    assert.equal(missingFile.paths.length, 0);

    const missingSymbol = traceRepositoryDataFlow(session, 'missingSymbol in src/target.ts');
    assert.equal(missingSymbol.targetResolution.status, 'unresolved');
    assert.equal(missingSymbol.targetResolution.requestedPath, 'src/target.ts');
    assert.equal(missingSymbol.paths.length, 0);
  });
});

test('Data-Flow exact targets: same-named symbols remain scoped to the requested file', async () => {
  await withAnalyzedFixture({
    'src/left.ts': 'export function runTarget() { return "left"; }',
    'src/right.ts': 'export function runTarget() { return "right"; }',
  }, ({ session }) => {
    const trace = traceRepositoryDataFlow(session, 'runTarget in src/right.ts');
    assert.equal(trace.targetResolution.status, 'resolved');
    assert.equal(trace.targetResolution.requestedPath, 'src/right.ts');
    assert.ok(trace.paths.length > 0);
    assert.ok(steps(trace).every((step) => step.filePath === 'src/right.ts'));
  });
});
