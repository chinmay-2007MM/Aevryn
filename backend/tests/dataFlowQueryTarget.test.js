import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { traceRepositoryDataFlow } from '../src/services/dataFlowTracingService.js';

async function analyzeFixture(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-data-flow-target-'));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(root, relativePath);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content, 'utf8');
    }
    const discovery = await discoverRepositoryFiles(root);
    const initialSession = {
      id: randomUUID(),
      name: 'query target fixture',
      source: 'test',
      tempDir: root,
      discovery,
    };
    const result = await analyzeRepositorySession(initialSession);
    return { root, session: { ...initialSession, ...result } };
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true });
    throw error;
  }
}

test('exact supported TypeScript symbol resolves only in the requested file', async () => {
  const fixture = await analyzeFixture({
    'src/target.ts': 'export function calculateTotal() { return 42; }',
    'src/other.ts': 'export function calculateTotal() { return -1; }',
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'calculateTotal in src/target.ts');
    assert.equal(trace.repositoryId, fixture.session.id);
    assert.equal(trace.targetResolution.status, 'resolved');
    assert.equal(trace.targetResolution.requestedPath, 'src/target.ts');
    assert.equal(trace.targetResolution.requestedSymbol, 'calculateTotal');
    assert.deepEqual(
      trace.paths.flatMap((item) => item.steps).map((step) => [step.filePath, step.symbolName, step.startLine]),
      [['src/target.ts', 'calculateTotal', 1]]
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('exact supported Python symbol resolves from its parsed source file', async () => {
  const fixture = await analyzeFixture({
    'service/orders.py': 'def calculate_order_total(value):\n    return value + 1\n',
    'service/other.py': 'def calculate_order_total(value):\n    return value - 1\n',
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'calculate_order_total in service/orders.py');
    assert.equal(trace.targetResolution.status, 'resolved');
    assert.equal(trace.targetResolution.language, 'python');
    assert.deepEqual(
      trace.paths.flatMap((item) => item.steps).map((step) => [step.filePath, step.symbolName, step.startLine]),
      [['service/orders.py', 'calculate_order_total', 1]]
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('path-qualified Go symbol returns an explicit unsupported result without fuzzy fallback', async () => {
  const fixture = await analyzeFixture({
    'api/examples/chat/main.go': 'package main\nfunc main() { client.Chat(ctx, req, callback) }\n',
    'src/ChatPanel.tsx': 'export function ChatPanel() { return null; }',
    'cmd/launch/pi_setup.mjs': 'export function setupPi() { return true; }',
  });
  try {
    const trace = traceRepositoryDataFlow(
      fixture.session,
      'client.Chat in api/examples/chat/main.go'
    );
    assert.equal(trace.targetResolution.status, 'unsupported');
    assert.equal(trace.targetResolution.requestedPath, 'api/examples/chat/main.go');
    assert.equal(trace.targetResolution.requestedSymbol, 'client.Chat');
    assert.equal(trace.targetResolution.language, 'go');
    assert.match(trace.targetResolution.message, /does not support the go language/i);
    assert.deepEqual(trace.paths, []);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('an exact path missing from the discovered inventory does not fall back to other files', async () => {
  const fixture = await analyzeFixture({
    'src/target.ts': 'export function targetFunction() { return true; }',
  });
  try {
    const trace = traceRepositoryDataFlow(
      fixture.session,
      'targetFunction in src/missing.ts'
    );
    assert.equal(trace.targetResolution.status, 'unresolved');
    assert.equal(trace.targetResolution.requestedPath, 'src/missing.ts');
    assert.match(trace.targetResolution.message, /not found in this repository.*inventory/i);
    assert.deepEqual(trace.paths, []);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('a discovered filename without directories stays scoped to its unique repository file', async () => {
  const fixture = await analyzeFixture({
    'backend/src/services/authService.js': 'export function authenticateUser() { return true; }',
    'frontend/src/client.js': 'export function unrelatedClient() { return false; }',
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'authService.js');
    assert.equal(trace.targetResolution.status, 'file_resolved');
    assert.equal(trace.targetResolution.requestedPath, 'backend/src/services/authService.js');
    assert.ok(trace.paths.length > 0);
    assert.ok(
      trace.paths.flatMap((item) => item.steps).every(
        (step) => step.filePath === 'backend/src/services/authService.js'
      )
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('same-named exact symbols are ambiguous without a path and stay path-scoped with one', async () => {
  const fixture = await analyzeFixture({
    'src/left.ts': 'export function runTarget() { return "left"; }',
    'src/right.ts': 'export function runTarget() { return "right"; }',
  });
  try {
    const ambiguous = traceRepositoryDataFlow(fixture.session, 'runTarget');
    assert.equal(ambiguous.targetResolution.status, 'unresolved');
    assert.match(ambiguous.targetResolution.message, /ambiguous/i);
    assert.deepEqual(ambiguous.paths, []);

    const qualified = traceRepositoryDataFlow(fixture.session, 'runTarget in src/left.ts');
    assert.equal(qualified.targetResolution.status, 'resolved');
    assert.deepEqual(
      qualified.paths.flatMap((item) => item.steps).map((step) => step.filePath),
      ['src/left.ts']
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('ordinary natural-language query still uses existing candidate ranking', async () => {
  const fixture = await analyzeFixture({
    'src/Login.tsx': "import { submitLogin } from './api';\nexport function Login() { return submitLogin(); }",
    'src/api.ts': 'export function submitLogin() { return true; }',
  });
  try {
    const trace = traceRepositoryDataFlow(
      fixture.session,
      'Trace the login flow from Login to the API'
    );
    assert.equal(trace.targetResolution, undefined);
    assert.ok(trace.paths.flatMap((item) => item.steps).some((step) => step.filePath === 'src/Login.tsx'));
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});
