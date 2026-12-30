import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';

const frontendManifest = JSON.stringify({
  name: 'fixture-frontend',
  dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
});
const backendManifest = JSON.stringify({
  name: 'fixture-backend',
  dependencies: { express: '^4.21.0' },
});

async function analyzeFixture(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-rest-scope-'));
  const fixtureFiles = {
    'frontend/package.json': frontendManifest,
    'backend/package.json': backendManifest,
    ...files,
  };
  for (const [relativePath, content] of Object.entries(fixtureFiles)) {
    const fullPath = path.join(root, relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content, 'utf8');
  }
  const discovery = await discoverRepositoryFiles(root);
  const session = { id: 'rest-scope-fixture', name: 'scope fixture', source: 'test', tempDir: root, discovery };
  return { root, result: await analyzeRepositorySession(session) };
}

test('REST scope: Axios call in the React package links to the Express route', async () => {
  // Ground truth: frontend/src/api.js calls apiClient.get('/api/items');
  // backend/src/app.js mounts itemRouter at /api and the router declares GET /items.
  const fixture = await analyzeFixture({
    'frontend/src/api.js': "export const loadItems = () => apiClient.get('/api/items');",
    'backend/src/app.js': "import express from 'express';\nimport itemRouter from './routes/items.js';\nconst app = express();\napp.use('/api', itemRouter);",
    'backend/src/routes/items.js': "import express from 'express';\nconst router = express.Router();\nrouter.get('/items', loadItems);\nfunction loadItems(req, res) { res.json([]); }\nexport default router;",
  });
  try {
    assert.equal(fixture.result.restApiLinks.calls.length, 1);
    assert.equal(fixture.result.restApiLinks.calls[0].sourcePath, 'frontend/src/api.js');
    assert.equal(fixture.result.restApiLinks.links.length, 1);
    assert.equal(fixture.result.restApiLinks.links[0].routePath, '/api/items');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('REST scope: fetch call in the React package links to the Express route', async () => {
  // Ground truth: the frontend function calls fetch with a literal GET endpoint;
  // Express mounts the router at /api and declares GET /health.
  const fixture = await analyzeFixture({
    'frontend/src/api.js': "export const health = () => fetch('/api/health');",
    'backend/src/app.js': "import express from 'express';\nimport healthRouter from './routes/health.js';\nconst app = express();\napp.use('/api', healthRouter);",
    'backend/src/routes/health.js': "import express from 'express';\nconst router = express.Router();\nrouter.get('/health', getHealth);\nfunction getHealth(req, res) { res.json({ ok: true }); }\nexport default router;",
  });
  try {
    assert.equal(fixture.result.restApiLinks.calls.length, 1);
    assert.equal(fixture.result.restApiLinks.calls[0].sourcePath, 'frontend/src/api.js');
    assert.equal(fixture.result.restApiLinks.links[0]?.routePath, '/api/health');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('REST scope: backend requests are separate and test requests are excluded', async () => {
  // Ground truth: one fetch is in the frontend package, one is in an Express
  // service, and one is in a node:test file. Only the first is frontend-originated.
  const fixture = await analyzeFixture({
    'frontend/src/api.js': "export const load = () => fetch('/api/items');",
    'backend/src/app.js': "import express from 'express';\nconst app = express();\napp.get('/api/items', listItems);\nfunction listItems(req, res) { res.json([]); }",
    'backend/src/services/remote.js': "export const loadRemote = () => fetch('https://internal.example/items');\nexport const lookupOperation = (openApiIndex) => openApiIndex.get('/items');",
    'backend/tests/remote.test.js': "import test from 'node:test';\ntest('requests remote service', async () => fetch('http://127.0.0.1:1/fixture'));",
  });
  try {
    assert.equal(fixture.result.restApiLinks.calls.length, 1);
    assert.equal(fixture.result.restApiLinks.calls[0].sourcePath, 'frontend/src/api.js');
    assert.equal(fixture.result.restApiLinks.backendCalls.length, 1);
    assert.equal(fixture.result.restApiLinks.backendCalls[0].sourcePath, 'backend/src/services/remote.js');
    assert.equal(fixture.result.restApiLinks.excludedCalls.length, 1);
    assert.equal(fixture.result.restApiLinks.excludedCalls[0].reason, 'test_file');
    assert.equal(fixture.result.restApiLinks.excludedCalls[0].sourcePath, 'backend/tests/remote.test.js');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Express route composition: nested imported routers compose every literal prefix', async () => {
  // Ground truth: /api mounts apiRouter, /v1 mounts itemRouter, and the local
  // route is GET /items, so the effective endpoint is GET /api/v1/items.
  const fixture = await analyzeFixture({
    'frontend/src/api.js': "export const load = () => fetch('/api/v1/items');",
    'backend/src/app.js': "import express from 'express';\nimport apiRouter from './routes/index.js';\nconst app = express();\napp.use('/api', apiRouter);",
    'backend/src/routes/index.js': "import express from 'express';\nimport itemRouter from './items.js';\nconst router = express.Router();\nrouter.use('/v1', itemRouter);\nexport default router;",
    'backend/src/routes/items.js': "import express from 'express';\nconst router = express.Router();\nrouter.get('/items', listItems);\nfunction listItems(req, res) { res.json([]); }\nexport default router;",
  });
  try {
    const route = fixture.result.restApiLinks.routes.find((item) => item.relativePath === 'backend/src/routes/items.js');
    assert.equal(route?.fullPath, '/api/v1/items');
    assert.equal(fixture.result.restApiLinks.links[0]?.routePath, '/api/v1/items');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Express route composition: factory-created nested routers preserve factory scope', async () => {
  // Ground truth: createApiRouter returns router after mounting createAuthRouter
  // at /auth; createAuthRouter returns its own router with GET /me. The app adds /api.
  const fixture = await analyzeFixture({
    'frontend/src/api.js': "export const getMe = () => fetch('/api/auth/me');",
    'backend/src/app.js': "import express from 'express';\nimport { createApiRouter } from './routes/index.js';\nconst app = express();\napp.use('/api', createApiRouter());",
    'backend/src/routes/index.js': "import express from 'express';\nimport { createAuthRouter } from './auth.js';\nexport function createApiRouter() {\n  const router = express.Router();\n  router.use('/auth', createAuthRouter());\n  return router;\n}",
    'backend/src/routes/auth.js': "import express from 'express';\nexport function createAuthRouter() {\n  const router = express.Router();\n  router.get('/me', getMe);\n  return router;\n}\nfunction getMe(req, res) { res.json({}); }",
  });
  try {
    const route = fixture.result.restApiLinks.routes.find((item) => item.relativePath === 'backend/src/routes/auth.js');
    assert.equal(route?.fullPath, '/api/auth/me');
    assert.equal(route?.resolutionStatus, 'resolved');
    assert.equal(fixture.result.restApiLinks.links[0]?.routePath, '/api/auth/me');
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Express route composition: a dynamic mount prefix remains unresolved', async () => {
  // Ground truth: API_PREFIX comes from runtime configuration, so only the local
  // route /items is known; no effective public endpoint can be asserted.
  const fixture = await analyzeFixture({
    'frontend/src/api.js': "export const load = () => fetch('/api/items');",
    'backend/src/app.js': "import express from 'express';\nimport itemRouter from './routes/items.js';\nconst app = express();\nconst prefix = process.env.API_PREFIX;\napp.use(prefix, itemRouter);",
    'backend/src/routes/items.js': "import express from 'express';\nconst router = express.Router();\nrouter.get('/items', listItems);\nfunction listItems(req, res) { res.json([]); }\nexport default router;",
  });
  try {
    const route = fixture.result.restApiLinks.routes.find((item) => item.relativePath === 'backend/src/routes/items.js');
    assert.equal(route?.localPath, '/items');
    assert.equal(route?.resolutionStatus, 'partial');
    assert.equal(route?.fullPath, null);
    assert.equal(fixture.result.restApiLinks.links.length, 0);
    assert.equal(fixture.result.restApiLinks.unresolved.length, 1);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test('Express route composition: a factory route is not linked when the returned router differs', async () => {
  // Ground truth: the factory registers GET /items on `router`, but returns
  // `otherRouter`. The app mounts only the returned router, so /api/items is not
  // established by these source declarations.
  const fixture = await analyzeFixture({
    'frontend/src/api.js': "export const load = () => fetch('/api/items');",
    'backend/src/app.js': "import express from 'express';\nimport { createItemRouter } from './routes/items.js';\nconst app = express();\napp.use('/api', createItemRouter());",
    'backend/src/routes/items.js': "import express from 'express';\nexport function createItemRouter() {\n  const router = express.Router();\n  const otherRouter = express.Router();\n  router.get('/items', listItems);\n  return otherRouter;\n}\nfunction listItems(req, res) { res.json([]); }",
  });
  try {
    const route = fixture.result.restApiLinks.routes.find((item) => item.relativePath === 'backend/src/routes/items.js');
    assert.equal(route?.localPath, '/items');
    assert.equal(route?.resolutionStatus, 'partial');
    assert.equal(route?.fullPath, null);
    assert.equal(fixture.result.restApiLinks.links.length, 0);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});
