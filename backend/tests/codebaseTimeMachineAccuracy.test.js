import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { analyzeChangeImpact } from '../src/services/changeImpactService.js';

async function analyzeFixture(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-time-machine-'));
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content, 'utf8');
  }
  const discovery = await discoverRepositoryFiles(root);
  const base = { id: 'time-machine-accuracy-fixture', name: 'fixture', source: 'test', tempDir: root, discovery };
  const result = await analyzeRepositorySession(base);
  return { root, session: { ...base, ...result, graph: result.graph, analysis: result } };
}

function recordFor(impact, relativePath) {
  return [...impact.directDependents, ...impact.indirectDependents]
    .find((item) => item.relativePath === relativePath);
}

test('Time Machine uses resolved import edges for direct and multi-hop paths with source evidence', async () => {
  const fixture = await analyzeFixture({
    'src/core.js': 'export function core() { return 1; }',
    'src/middle.js': "import { core } from './core.js';\nexport function middle() { return core(); }",
    'src/consumer.js': "import { middle } from './middle.js';\nexport function consumer() { return middle(); }",
  });
  try {
    const impact = analyzeChangeImpact(fixture.session, { type: 'file', value: 'src/core.js' });
    const direct = recordFor(impact, 'src/middle.js');
    const indirect = recordFor(impact, 'src/consumer.js');
    assert.ok(direct);
    assert.equal(direct.depth, 1);
    assert.equal(direct.certainty, 'verified');
    assert.equal(direct.dependencyPaths[0].edges[0].type, 'IMPORTS');
    assert.equal(direct.dependencyPaths[0].edges[0].sourcePath, 'src/middle.js');
    assert.equal(direct.dependencyPaths[0].edges[0].line, 1);
    assert.match(direct.dependencyPaths[0].edges[0].evidence, /import.*core\.js/);

    assert.ok(indirect);
    assert.equal(indirect.depth, 2);
    assert.deepEqual(indirect.dependencyPath, ['core.js', 'src/middle.js', 'src/consumer.js']);
    assert.deepEqual(indirect.dependencyPaths[0].edges.map((edge) => edge.type), ['IMPORTS', 'IMPORTS']);
    assert.deepEqual(indirect.dependencyPaths[0].edges.map((edge) => edge.line), [1, 1]);
    assert.equal(indirect.dependencyPaths[0].certainty, 'verified');
    assert.equal(impact.traversal.complete, true);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Time Machine follows a verified frontend API call through REST and route dispatch edges', async () => {
  const fixture = await analyzeFixture({
    'frontend/package.json': JSON.stringify({ name: 'fixture-web', dependencies: { react: '^19.0.0' } }),
    'frontend/src/client.js': "export function loadItems() { return fetch('/api/items'); }",
    'backend/package.json': JSON.stringify({ name: 'fixture-api', dependencies: { express: '^4.0.0' } }),
    'backend/src/server.js': "import express from 'express';\nimport routes from './routes.js';\nconst app = express();\napp.use('/api', routes);",
    'backend/src/routes.js': "import express from 'express';\nimport { getItems } from './controller.js';\nconst router = express.Router();\nrouter.get('/items', getItems);\nexport default router;",
    'backend/src/controller.js': "import { listItems } from './service.js';\nexport function getItems(req, res) { return listItems(); }",
    'backend/src/service.js': 'export function listItems() { return []; }',
  });
  try {
    const api = fixture.session.restApiLinks.links.find((link) => link.sourceCaller === 'loadItems');
    assert.ok(api);
    assert.equal(api.resolutionStatus, 'confirmed');
    assert.equal(api.endpoint, '/api/items');
    const impact = analyzeChangeImpact(fixture.session, { type: 'symbol', value: 'getItems' });
    assert.ok(impact.affectedRoutes.some((route) => route.label === 'GET /api/items'));
    const frontend = [...impact.directDependents, ...impact.indirectDependents]
      .find((item) => item.type === 'function' && item.label === 'loadItems');
    assert.ok(frontend);
    const pathRecord = frontend.dependencyPaths.find((item) =>
      item.edges.some((edge) => edge.type === 'REST_CALLS')
    );
    assert.ok(pathRecord);
    assert.equal(pathRecord.certainty, 'verified');
    assert.deepEqual(pathRecord.edges.map((edge) => edge.type), [
      'ROUTE_DISPATCHES_TO', 'REST_CALLS', 'ISSUES_REQUEST',
    ]);
    assert.deepEqual(pathRecord.edges.map((edge) => edge.line), [4, 1, 1]);
    assert.ok(pathRecord.edges.every((edge) => edge.evidence));
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Time Machine retains route-controller-service path and verifies import-bound CALLS evidence', async () => {
  const fixture = await analyzeFixture({
    'backend/src/server.js': "import express from 'express';\nimport routes from './routes.js';\nconst app = express();\napp.use('/api', routes);",
    'backend/src/routes.js': "import express from 'express';\nimport { getItems } from './controller.js';\nconst router = express.Router();\nrouter.get('/items', getItems);\nexport default router;",
    'backend/src/controller.js': "import { listItems } from './service.js';\nexport function getItems(req, res) { return listItems(); }",
    'backend/src/service.js': 'export function listItems() { return []; }',
  });
  try {
    const impact = analyzeChangeImpact(fixture.session, { type: 'symbol', value: 'listItems' });
    const controller = recordFor(impact, 'backend/src/controller.js');
    assert.ok(controller);
    assert.equal(controller.certainty, 'verified');
    assert.equal(controller.dependencyPaths[0].edges[0].type, 'CALLS');
    assert.equal(controller.dependencyPaths[0].edges[0].line, 2);
    assert.ok(impact.affectedRoutes.some((route) => route.label === 'GET /api/items'));
    assert.equal(impact.inferredAffectedRoutes.some((route) => route.label === 'GET /api/items'), false);
    const routeRecord = impact.affectedRoutes.find((route) => route.label === 'GET /api/items');
    assert.ok(routeRecord.dependencyPaths.some((item) =>
      item.edges.map((edge) => edge.type).join(',') === 'CALLS,ROUTE_DISPATCHES_TO'
    ));
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Time Machine preserves distinct valid paths to one dependent without duplicate nodes or paths', async () => {
  const fixture = await analyzeFixture({
    'src/core.js': 'export function core() { return 1; }',
    'src/left.js': "import { core } from './core.js';\nexport function left() { return core(); }",
    'src/right.js': "import { core } from './core.js';\nexport function right() { return core(); }",
    'src/consumer.js': "import { left } from './left.js';\nimport { right } from './right.js';\nexport function consumer() { left(); return right(); }",
  });
  try {
    const impact = analyzeChangeImpact(fixture.session, { type: 'file', value: 'src/core.js' });
    const consumer = recordFor(impact, 'src/consumer.js');
    assert.ok(consumer);
    assert.equal(consumer.dependencyPaths.length, 2);
    assert.equal(new Set(consumer.dependencyPaths.map((item) => item.signature)).size, 2);
    assert.deepEqual(
      consumer.dependencyPaths.map((item) => item.dependencyPath[1]).sort(),
      ['src/left.js', 'src/right.js']
    );
    const allIds = [...impact.directDependents, ...impact.indirectDependents].map((item) => item.id);
    assert.equal(new Set(allIds).size, allIds.length);
    assert.equal(new Set(impact.impactPaths.map((item) => `${item.dependentId}:${item.edges.map((edge) => edge.id).join('|')}`)).size, impact.impactPaths.length);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Time Machine excludes unrelated same-name files and does not fabricate dependency chains', async () => {
  const fixture = await analyzeFixture({
    'src/core.js': 'export function shared() { return "core"; }',
    'src/other.js': 'export function shared() { return "other"; }',
    'src/otherConsumer.js': "import { shared } from './other.js';\nexport function consumeOther() { return shared(); }",
    'src/unrelated.js': 'export function unrelated() { return 1; }',
    'src/routes.js': "import express from 'express';\nexport function actualHandler() { return 1; }\nexport function unrelatedHelper() { return 2; }\nconst app = express();\napp.get('/items', actualHandler);",
  });
  try {
    const impact = analyzeChangeImpact(fixture.session, { type: 'file', value: 'src/core.js' });
    const affectedPaths = [...impact.directDependents, ...impact.indirectDependents]
      .map((item) => item.relativePath).filter(Boolean);
    assert.equal(affectedPaths.includes('src/otherConsumer.js'), false);
    assert.equal(affectedPaths.includes('src/unrelated.js'), false);
    assert.deepEqual(impact.impactPaths, []);

    const unrelatedSymbolImpact = analyzeChangeImpact(fixture.session, {
      type: 'symbol', value: 'unrelatedHelper',
    });
    assert.equal(unrelatedSymbolImpact.affectedRoutes.some((route) => route.label === 'GET /items'), false);
    assert.equal(unrelatedSymbolImpact.inferredAffectedRoutes.some((route) => route.label === 'GET /items'), false);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Time Machine reports missing imports without inventing dependency nodes', async () => {
  const fixture = await analyzeFixture({
    'src/consumer.js': "import { missing } from './not-present.js';\nexport function consumer() { return missing(); }",
  });
  try {
    const impact = analyzeChangeImpact(fixture.session, { type: 'file', value: 'src/consumer.js' });
    assert.ok(impact.unresolvedDependencies.some((item) =>
      item.specifier === './not-present.js' && item.sourcePath === 'src/consumer.js' && item.line === 1
    ));
    assert.equal(impact.directDependents.length, 0);
    assert.equal(impact.indirectDependents.length, 0);
    assert.equal(impact.impactPaths.length, 0);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Time Machine handles cycles once and exposes depth truncation as incomplete', async () => {
  const files = {
    'src/level0.js': 'export function root() { return 0; }',
    'src/level1.js': "import { root } from './level0.js';\nexport function level1() { return root(); }",
  };
  for (let index = 2; index <= 8; index += 1) {
    files[`src/level${index}.js`] = `import { level${index - 1} } from './level${index - 1}.js';\nexport function level${index}() { return level${index - 1}(); }`;
  }
  files['src/level1.js'] += "\nimport { level8 } from './level8.js';\nexport function closeCycle() { return level8(); }";
  const fixture = await analyzeFixture(files);
  try {
    const impact = analyzeChangeImpact(fixture.session, { type: 'file', value: 'src/level0.js' });
    const ids = [...impact.directDependents, ...impact.indirectDependents].map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(impact.traversal.truncated, true);
    assert.equal(impact.traversal.complete, false);
    assert.ok(impact.traversal.reasons.includes('max_depth'));
    assert.equal(impact.traversal.limits.maxDepth, 6);
    assert.ok(impact.indirectDependents.every((item) => item.depth <= 6));
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Time Machine exposes affected-node truncation instead of returning a complete-looking result', async () => {
  const files = { 'src/root.js': 'export function root() { return 0; }' };
  for (let index = 0; index < 125; index += 1) {
    files[`src/consumer${index}.js`] = `import { root } from './root.js';\nexport function consumer${index}() { return root(); }`;
  }
  const fixture = await analyzeFixture(files);
  try {
    const impact = analyzeChangeImpact(fixture.session, { type: 'file', value: 'src/root.js' });
    assert.equal(impact.directDependents.length, 120);
    assert.equal(impact.traversal.truncated, true);
    assert.equal(impact.traversal.complete, false);
    assert.ok(impact.traversal.reasons.includes('max_affected_nodes'));
    assert.equal(impact.traversal.limits.maxAffectedNodes, 120);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Time Machine exposes omitted-path and state-limit truncation', async () => {
  const files = { 'src/root.js': 'export function root() { return 0; }' };
  const width = 4;
  const depth = 6;
  for (let level = 1; level <= depth; level += 1) {
    for (let index = 0; index < width; index += 1) {
      const imports = level === 1
        ? "import { root } from './root.js';"
        : Array.from({ length: width }, (_, previous) =>
          `import { level${level - 1}_${previous} } from './level${level - 1}_${previous}.js';`
        ).join('\n');
      const returned = level === 1
        ? 'root()'
        : `level${level - 1}_0()`;
      files[`src/level${level}_${index}.js`] = `${imports}\nexport function level${level}_${index}() { return ${returned}; }`;
    }
  }
  const fixture = await analyzeFixture(files);
  try {
    const impact = analyzeChangeImpact(fixture.session, { type: 'file', value: 'src/root.js' });
    const levelThree = impact.indirectDependents.find((item) => item.relativePath === 'src/level3_0.js');
    assert.ok(levelThree);
    assert.equal(levelThree.dependencyPaths.length, 8);
    assert.equal(impact.traversal.truncated, true);
    assert.equal(impact.traversal.complete, false);
    assert.ok(impact.traversal.reasons.includes('max_paths_per_node'));
    assert.ok(impact.traversal.reasons.includes('max_traversal_states'));
    assert.ok(impact.traversal.omittedPaths > 0);
    assert.equal(impact.traversal.exploredStates, impact.traversal.limits.maxTraversalStates);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});
