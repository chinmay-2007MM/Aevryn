import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { traceRepositoryDataFlow } from '../src/services/dataFlowTracingService.js';

async function analyzeFixture(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-data-flow-precision-'));
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content, 'utf8');
  }
  const discovery = await discoverRepositoryFiles(root);
  const session = { id: 'data-flow-precision-fixture', name: 'precision fixture', source: 'test', tempDir: root, discovery };
  const result = await analyzeRepositorySession(session);
  return { root, session: { ...session, ...result } };
}

function pathSteps(trace) {
  return trace.paths.flatMap((path) => path.steps);
}

test('Data-Flow symbol resolution: normal named import resolves its exported definition', async () => {
  // Ground truth: entry.js imports and calls exported loadData from data.js.
  const fixture = await analyzeFixture({
    'src/data.js': 'export function loadData() { return "data"; }',
    'src/entry.js': "import { loadData } from './data.js';\nexport function startNormal() { return loadData(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startNormal');
    const step = pathSteps(trace).find((item) => item.symbolName === 'loadData');
    assert.ok(step);
    assert.equal(step.filePath, 'src/data.js');
    assert.equal(step.startLine, 1);
    assert.equal(step.relationType, 'DIRECT');
    assert.match(step.evidence, /loadData\(\).*src\/entry\.js:2/);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: named import alias resolves the imported name, not local alias', async () => {
  // Ground truth: fetchData is the local binding for the exported loadData symbol.
  const fixture = await analyzeFixture({
    'src/data.js': 'export function loadData() { return "aliased data"; }',
    'src/entry.js': "import { loadData as fetchData } from './data.js';\nexport function startAlias() { return fetchData(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startAlias');
    const step = pathSteps(trace).find((item) => item.symbolName === 'loadData');
    assert.ok(step);
    assert.equal(step.filePath, 'src/data.js');
    assert.equal(step.relationType, 'DIRECT');
    assert.match(step.evidence, /fetchData\(\).*src\/entry\.js:2/);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: a default import follows its default-exported function', async () => {
  // Ground truth: startDefault imports the module's default function binding.
  const fixture = await analyzeFixture({
    'src/data.js': 'export default function loadDefault() { return "default"; }',
    'src/entry.js': "import loadDefault from './data.js';\nexport function startDefault() { return loadDefault(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startDefault');
    const step = pathSteps(trace).find((item) => item.symbolName === 'loadDefault' && item.filePath === 'src/data.js');
    assert.ok(step);
    assert.equal(step.startLine, 1);
    assert.equal(step.relationType, 'DIRECT');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: an exported alias maps to the local definition', async () => {
  // Ground truth: the module exports localLoad under publicLoad; entry imports
  // publicLoad as fetchData and calls that exact binding.
  const fixture = await analyzeFixture({
    'src/data.js': 'function localLoad() { return "aliased export"; }\nexport { localLoad as publicLoad };',
    'src/entry.js': "import { publicLoad as fetchData } from './data.js';\nexport function startExportAlias() { return fetchData(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startExportAlias');
    const step = pathSteps(trace).find((item) => item.symbolName === 'localLoad' && item.filePath === 'src/data.js');
    assert.ok(step);
    assert.equal(step.startLine, 1);
    assert.equal(step.relationType, 'DIRECT');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: overloaded exports resolve to their single implementation', async () => {
  // Ground truth: the first declaration is a signature; the second has the body.
  const fixture = await analyzeFixture({
    'src/data.ts': 'export function lookup(value: string): string;\nexport function lookup(value: unknown) { return String(value); }',
    'src/entry.ts': "import { lookup } from './data.ts';\nexport function startLookup() { return lookup('value'); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startLookup');
    const step = pathSteps(trace).find((item) => item.symbolName === 'lookup' && item.filePath === 'src/data.ts');
    assert.ok(step);
    assert.equal(step.startLine, 2);
    assert.equal(step.relationType, 'DIRECT');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: multiple aliases from one module retain independent bindings', async () => {
  // Ground truth: one.js exports first/second; entry binds them as alpha/beta.
  const fixture = await analyzeFixture({
    'src/data.js': 'export function first() { return 1; }\nexport function second() { return 2; }',
    'src/entry.js': "import { first as alpha, second as beta } from './data.js';\nexport function startMultiple() { alpha(); return beta(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startMultiple');
    const targets = new Set(pathSteps(trace).filter((item) => item.filePath === 'src/data.js').map((item) => item.symbolName));
    assert.ok(targets.has('first'));
    assert.ok(targets.has('second'));
    assert.equal(pathSteps(trace).filter((item) => item.filePath === 'src/data.js').every((item) => item.relationType === 'DIRECT'), true);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: same exported name from different modules follows each import binding', async () => {
  // Ground truth: run in left.js and run in right.js are different exports;
  // the aliases in entry.js identify each module explicitly.
  const fixture = await analyzeFixture({
    'src/left.js': 'export function run() { return "left"; }',
    'src/right.js': 'export function run() { return "right"; }',
    'src/entry.js': "import { run as runLeft } from './left.js';\nimport { run as runRight } from './right.js';\nexport function startBoth() { runLeft(); return runRight(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startBoth');
    const targets = new Set(pathSteps(trace).filter((item) => item.symbolName === 'run').map((item) => item.filePath));
    assert.deepEqual([...targets].sort(), ['src/left.js', 'src/right.js']);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: a non-exported imported name stays unresolved at its actual callsite', async () => {
  // Ground truth: hidden exists in module.js but is not exported, so the import
  // cannot establish a relationship to its line 1 definition.
  const fixture = await analyzeFixture({
    'src/module.js': 'function hidden() { return "private"; }',
    'src/entry.js': "import { hidden } from './module.js';\nexport function startMissing() { return hidden(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startMissing');
    const step = pathSteps(trace).find((item) => item.relationType === 'UNRESOLVED');
    assert.ok(step);
    assert.equal(step.filePath, 'src/entry.js');
    assert.equal(step.startLine, 2);
    assert.equal(step.endLine, 2);
    assert.match(step.evidence, /not exported|export.*not found/i);
    assert.notEqual(step.filePath, 'src/module.js');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: a missing local import stays unresolved without a fabricated target', async () => {
  // Ground truth: the relative module is absent from the fixture, so neither a
  // definition path nor definition line exists to support a direct relation.
  const fixture = await analyzeFixture({
    'src/entry.js': "import { loadRemote } from './missing.js';\nexport function startMissingModule() { return loadRemote(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startMissingModule');
    const step = pathSteps(trace).find((item) => item.relationType === 'UNRESOLVED');
    assert.ok(step);
    assert.equal(step.filePath, 'src/entry.js');
    assert.equal(step.startLine, 2);
    assert.match(step.evidence, /could not be resolved/i);
    assert.equal(pathSteps(trace).some((item) => item.filePath === 'src/missing.js'), false);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: circular aliased imports terminate with actual source locations', async () => {
  // Ground truth: alpha imports beta as betaAlias and beta imports alpha as
  // alphaAlias. Both calls are explicit and the cycle has two definitions.
  const fixture = await analyzeFixture({
    'src/alpha.js': "import { beta as betaAlias } from './beta.js';\nexport function alpha() { return betaAlias(); }",
    'src/beta.js': "import { alpha as alphaAlias } from './alpha.js';\nexport function beta() { return alphaAlias(); }",
    'src/entry.js': "import { alpha } from './alpha.js';\nexport function startCycle() { return alpha(); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startCycle');
    assert.ok(trace.paths.length > 0);
    assert.ok(trace.paths[0].steps.length <= 4);
    assert.ok(pathSteps(trace).some((item) => item.filePath === 'src/alpha.js' && item.startLine === 2));
    assert.ok(pathSteps(trace).some((item) => item.filePath === 'src/beta.js' && item.startLine === 2));
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow HTTP methods: literal methods persist and a dynamic fetch method stays unresolved', async () => {
  // Ground truth: the source declares GET, POST, PUT, DELETE and a runtime
  // method variable. The dynamic endpoint has a GET route, but the request
  // method itself is not statically known and must not link to it.
  const fixture = await analyzeFixture({
    'frontend/package.json': JSON.stringify({ name: 'fixture-web', dependencies: { react: '^19.0.0' } }),
    'frontend/src/api.js': [
      "export function readItems() { return fetch('/items'); }",
      "export function createItem() { return fetch('/items', { method: 'POST' }); }",
      "export function updateItem() { return fetch('/items/1', { method: 'PUT' }); }",
      "export function deleteItem() { return fetch('/items/1', { method: 'DELETE' }); }",
      "export function patchItem() { return fetch('/items/1', { method: 'PATCH' }); }",
      "export function unsupportedMethod() { return fetch('/dynamic', { method: 'CONNECT' }); }",
      "export function dynamicRequest(method) { return fetch('/dynamic', { method }); }",
      "const postOptions = { method: 'POST' };",
      "export function createWithOptions() { return fetch('/items', postOptions); }",
      "export function headItem() { return axios.head('/items/1'); }",
      "export function optionsItem() { return axios.options('/items/1'); }",
    ].join('\n'),
    'backend/pyproject.toml': '[project]\nname = "fixture-api"\ndependencies = ["fastapi"]',
    'backend/main.py': [
      'from fastapi import FastAPI',
      'app = FastAPI()',
      "@app.get('/items')\ndef read_items(): return []",
      "@app.post('/items')\ndef create_item(): return {}",
      "@app.put('/items/1')\ndef update_item(): return {}",
      "@app.delete('/items/1')\ndef delete_item(): return {}",
      "@app.patch('/items/1')\ndef patch_item(): return {}",
      "@app.head('/items/1')\ndef head_item(): return {}",
      "@app.options('/items/1')\ndef options_item(): return {}",
      "@app.get('/dynamic')\ndef dynamic_get(): return {}",
    ].join('\n'),
  });
  try {
    const calls = fixture.session.restApiLinks.calls;
    const methodByCaller = new Map(calls.map((call) => [call.caller, call]));
    assert.equal(methodByCaller.get('readItems')?.method, 'GET');
    assert.equal(methodByCaller.get('createItem')?.method, 'POST');
    assert.equal(methodByCaller.get('updateItem')?.method, 'PUT');
    assert.equal(methodByCaller.get('deleteItem')?.method, 'DELETE');
    assert.equal(methodByCaller.get('patchItem')?.method, 'PATCH');
    assert.equal(methodByCaller.get('createWithOptions')?.method, 'POST');
    assert.equal(methodByCaller.get('headItem')?.method, 'HEAD');
    assert.equal(methodByCaller.get('optionsItem')?.method, 'OPTIONS');
    assert.ok(fixture.session.restApiLinks.links.some((link) => link.sourceCaller === 'headItem' && link.method === 'HEAD'));
    assert.ok(fixture.session.restApiLinks.links.some((link) => link.sourceCaller === 'optionsItem' && link.method === 'OPTIONS'));
    const unsupportedCall = methodByCaller.get('unsupportedMethod');
    assert.equal(unsupportedCall.method, null);
    assert.equal(unsupportedCall.methodResolutionStatus, 'unsupported');
    assert.equal(fixture.session.restApiLinks.links.some((link) => link.sourceCaller === 'unsupportedMethod'), false);
    const dynamicCall = methodByCaller.get('dynamicRequest');
    assert.ok(dynamicCall);
    assert.equal(dynamicCall.method, null);
    assert.equal(dynamicCall.methodResolutionStatus, 'dynamic');
    assert.equal(dynamicCall.resolutionStatus, 'dynamic');
    assert.equal(calls.some((call) => call.caller === 'dynamicRequest' && call.method === 'GET'), false);
    assert.equal(fixture.session.restApiLinks.links.some((link) => link.sourceCaller === 'dynamicRequest'), false);
    assert.ok(fixture.session.restApiLinks.unresolved.some((call) => call.caller === 'dynamicRequest' && /method/i.test(call.reason)));

    const trace = traceRepositoryDataFlow(fixture.session, 'dynamicRequest');
    const dynamicStep = pathSteps(trace).find((step) => step.symbolName.startsWith('<dynamic method>'));
    assert.ok(dynamicStep);
    assert.equal(dynamicStep.relationType, 'UNRESOLVED');
    assert.equal(dynamicStep.confidence, 'low');
    assert.equal(dynamicStep.filePath, 'frontend/src/api.js');
    assert.equal(dynamicStep.startLine, 7);
    assert.match(dynamicStep.evidence, /method.*dynamic|dynamic.*method/i);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow HTTP methods: dynamic Axios request method is not linked as GET', async () => {
  // Ground truth: axios.request receives a runtime method and literal /items
  // path. A GET route exists, but the method is unknown in this source.
  const fixture = await analyzeFixture({
    'frontend/package.json': JSON.stringify({ name: 'fixture-web', dependencies: { react: '^19.0.0' } }),
    'frontend/src/api.js': "export function dynamicAxios(method) { return axios.request({ method, url: '/items' }); }",
    'backend/main.py': "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef get_items(): return []",
  });
  try {
    const call = fixture.session.restApiLinks.calls.find((item) => item.caller === 'dynamicAxios');
    assert.ok(call);
    assert.equal(call.method, null);
    assert.equal(call.methodResolutionStatus, 'dynamic');
    assert.equal(call.resolutionStatus, 'dynamic');
    assert.equal(fixture.session.restApiLinks.links.some((link) => link.sourceCaller === 'dynamicAxios'), false);
    const trace = traceRepositoryDataFlow(fixture.session, 'dynamicAxios');
    const step = pathSteps(trace).find((item) => item.symbolName.startsWith('<dynamic method>'));
    assert.equal(step?.relationType, 'UNRESOLVED');
    assert.match(step?.evidence || '', /method/i);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Data-Flow symbol resolution: computed member dispatch remains unresolved at its callsite', async () => {
  // Ground truth: the module namespace is imported, but runtime selects which
  // exported member to invoke; no single target can be established statically.
  const fixture = await analyzeFixture({
    'src/actions.js': 'export function save() { return "saved"; }\nexport function remove() { return "removed"; }',
    'src/entry.js': "import * as actions from './actions.js';\nexport function startDynamicDispatch(method) { return actions[method](); }",
  });
  try {
    const trace = traceRepositoryDataFlow(fixture.session, 'startDynamicDispatch');
    const step = pathSteps(trace).find((item) => item.relationType === 'UNRESOLVED');
    assert.ok(step);
    assert.equal(step.filePath, 'src/entry.js');
    assert.equal(step.startLine, 2);
    assert.match(step.evidence, /computed member name is dynamic/i);
    assert.equal(pathSteps(trace).some((item) => item.filePath === 'src/actions.js'), false);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});
