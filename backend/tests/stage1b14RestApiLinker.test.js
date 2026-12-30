import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { traceRepositoryDataFlow } from '../src/services/dataFlowTracingService.js';
import { retrieveRepositoryContext } from '../src/services/repositoryContextService.js';

async function analyze(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-1b14-'));
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content, 'utf8');
  }
  const discovery = await discoverRepositoryFiles(root);
  const result = await analyzeRepositorySession({ id: 'stage-1b14', name: 'synthetic', source: 'test', tempDir: root, discovery });
  return { root, result, session: { id: 'stage-1b14', name: 'synthetic', source: 'test', tempDir: root, discovery } };
}

test('Stage 1B.14: React fetch POST links to FastAPI route and handler with provenance', async () => {
  const fixture = await analyze({
    'web/CreateItem.tsx': `export async function createItem(payload: unknown) { return fetch('/api/v1/items/', { method: 'POST', body: JSON.stringify(payload) }); }`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.post('/api/v1/items/')\ndef create_item(payload):\n    return payload\n`,
  });
  try {
    const { result } = fixture;
    assert.equal(result.restApiLinks.links.length, 1);
    const link = result.restApiLinks.links[0];
    assert.equal(link.resolutionStatus, 'confirmed');
    assert.equal(link.targetHandler, 'create_item');
    assert.equal(link.provenance, 'fastapi_router_prefix_composition');
    assert.ok(result.graph.edges.some((edge) => edge.type === 'REST_CALLS' && edge.resolutionStatus === 'confirmed'));
    assert.ok(result.graph.edges.some((edge) => edge.type === 'ROUTE_DISPATCHES_TO' && edge.targetPath === 'api/main.py'));
    const context = await retrieveRepositoryContext({ ...fixture.session, ...result, analysis: result.summary }, 'How does the frontend communicate with the backend?');
    assert.equal(context.restApiLinks.length, 1);
    assert.ok(context.sourceExcerpts.some((excerpt) => excerpt.filePath === 'api/main.py'));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: Axios and axios request config calls discover common HTTP methods', async () => {
  const fixture = await analyze({
    'web/client.ts': `const client = axios.create({ baseURL: '/api/v2' });\nexport const list = () => client.get('/items');\nexport const save = (data) => axios({ method: 'POST', url: '/api/v2/items' });`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/api/v2/items')\ndef list_items(): return []\n@app.post('/api/v2/items')\ndef create_item(): return {}\n`,
  });
  try {
    const links = fixture.result.restApiLinks.links;
    assert.equal(links.length, 2);
    assert.ok(links.some((link) => link.method === 'GET' && link.targetHandler === 'list_items'));
    assert.ok(links.some((link) => link.method === 'POST' && link.targetHandler === 'create_item'));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: FastAPI APIRouter and include_router prefixes compose across Python modules', async () => {
  const fixture = await analyze({
    'web/items.ts': `export const add = (item) => fetch('/api/v1/items/', { method: 'POST', body: item });`,
    'api/main.py': `from fastapi import FastAPI\nfrom api.routes import router\napp = FastAPI()\napp.include_router(router, prefix='/api/v1')`,
    'api/routes.py': `from fastapi import APIRouter\nrouter = APIRouter(prefix='/items')\n@router.post('/')\nasync def create_item():\n    return {}`, 
  });
  try {
    const route = fixture.result.restApiLinks.routes.find((item) => item.framework === 'fastapi');
    assert.equal(route.fullPath, '/api/v1/items');
    assert.equal(fixture.result.restApiLinks.links[0]?.targetHandler, 'create_item');
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: Django include prefixes resolve to URL patterns and imported views', async () => {
  const fixture = await analyze({
    'web/package.json': JSON.stringify({ dependencies: { next: '^15.0.0', react: '^19.0.0' } }),
    'web/app/items/page.tsx': `export const add = () => fetch('/api/v1/items/', { method: 'POST' });\nexport const getOne = () => fetch('/api/v1/items/{item_id}');`,
    'server/urls.py': `from django.urls import path, include\nurlpatterns = [\n    path('api/v1/', include('server.api_urls')),\n]`,
    'server/api_urls.py': `from django.urls import path, re_path\nfrom server.views import create_item, get_item\nurlpatterns = [\n    path('items/', create_item),\n    re_path(r'^items/(?P<item_id>\\d+)/$', get_item),\n]`,
    'server/views.py': `def create_item(request):\n    return None\ndef get_item(request, item_id):\n    return None`,
  });
  try {
    const link = fixture.result.restApiLinks.links.find((candidate) => candidate.method === 'POST');
    assert.ok(link, JSON.stringify(fixture.result.restApiLinks));
    assert.equal(link.framework, 'django');
    assert.equal(link.routePath, '/api/v1/items');
    assert.equal(link.resolutionStatus, 'inferred');
    assert.equal(link.targetHandlerPath, 'server/views.py');
    assert.equal(link.targetHandler, 'create_item');
    assert.ok(fixture.result.restApiLinks.routes.some((route) => route.fullPath === '/api/v1/items/:item_id'));
    assert.ok(fixture.result.restApiLinks.links.some((candidate) => candidate.targetHandler === 'get_item'));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: React API client links through a mounted Express router', async () => {
  const fixture = await analyze({
    'web/items.ts': `export const loadItems = () => apiClient.get('/api/items');`,
    'server/app.js': `import express from 'express';\nimport itemRouter from './items.js';\nconst app = express();\napp.use('/api', itemRouter);`,
    'server/items.js': `import express from 'express';\nconst router = express.Router();\nrouter.get('/items', listItems);\nfunction listItems(req, res) { res.json([]); }\nexport default router;`,
  });
  try {
    assert.equal(fixture.result.restApiLinks.links.length, 1);
    assert.equal(fixture.result.restApiLinks.links[0].framework, 'express');
    assert.equal(fixture.result.restApiLinks.links[0].routePath, '/api/items');
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: static API_BASE templates and Axios baseURL compose without evaluating code', async () => {
  const fixture = await analyze({
    'web/client.ts': `const API_BASE = '/api/v3';\nexport const load = () => fetch(\`${'${API_BASE}'}/items\`);\nconst apiClient = axios.create({ baseURL: API_BASE });\nexport const save = () => apiClient.post('/items', {});`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/api/v3/items')\ndef list_items(): return []\n@app.post('/api/v3/items')\ndef create_item(): return {}`, 
  });
  try {
    assert.equal(fixture.result.restApiLinks.links.length, 2, JSON.stringify({ calls: fixture.result.restApiLinks.calls, unresolved: fixture.result.restApiLinks.unresolved }));
    assert.ok(fixture.result.restApiLinks.links.every((link) => link.endpoint === '/api/v3/items'));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: dynamic URLs stay unresolved and never create graph links', async () => {
  const fixture = await analyze({
    'web/items.ts': `export const load = (id) => fetch(\`/api/items/${'${id}'}\`);`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/api/items/{item_id}')\ndef get_item(item_id): return {}`, 
  });
  try {
    assert.equal(fixture.result.restApiLinks.links.length, 0);
    assert.equal(fixture.result.restApiLinks.unresolved[0].resolutionStatus, 'unresolved');
    assert.equal(fixture.result.graph.edges.some((edge) => edge.type === 'REST_CALLS'), false);
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: absolute URL path match stays inferred when host ownership is unverified', async () => {
  const fixture = await analyze({
    'web/items.ts': `export const load = () => fetch('https://api.example.test/items');`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef list_items(): return []`,
  });
  try {
    assert.equal(fixture.result.restApiLinks.links.length, 1);
    assert.equal(fixture.result.restApiLinks.links[0].resolutionStatus, 'inferred');
    assert.ok(fixture.result.restApiLinks.links[0].missingLinks.some((item) => /origin could not be verified/.test(item)));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: duplicate routes and method mismatches stay unresolved', async () => {
  const duplicate = await analyze({
    'web/items.ts': `export const load = () => fetch('/items', { method: 'GET' });`,
    'api/a.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef a(): return []`,
    'api/b.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef b(): return []`,
  });
  const mismatch = await analyze({
    'web/items.ts': `export const load = () => fetch('/items');`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.post('/items')\ndef create(): return {}`, 
  });
  const similar = await analyze({
    'web/items.ts': `export const load = () => fetch('/items');`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items/archive')\ndef archive(): return []`,
  });
  try {
    assert.match(duplicate.result.restApiLinks.unresolved[0].reason, /Multiple backend route candidates/);
    assert.match(mismatch.result.restApiLinks.unresolved[0].reason, /HTTP method is incompatible/);
    assert.match(similar.result.restApiLinks.unresolved[0].reason, /No statically matching backend route/);
  } finally {
    await fs.rm(duplicate.root, { recursive: true, force: true });
    await fs.rm(mismatch.root, { recursive: true, force: true });
    await fs.rm(similar.root, { recursive: true, force: true });
  }
});

test('Stage 1B.14: multiple callers link independently and OpenAPI operationId is retained', async () => {
  const fixture = await analyze({
    'web/items.ts': `export const listItems = () => apiClient.get('/items');\nexport const loadTwo = () => apiClient.get('/items');`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef list_items(): return []`,
    'openapi.json': JSON.stringify({ openapi: '3.0.0', paths: { '/items': { get: { operationId: 'listItems' } } } }),
    'openapi.yaml': `openapi: 3.0.0\npaths:\n  /items:\n    get:\n      operationId: listItemsYaml`,
  });
  try {
    assert.equal(fixture.result.restApiLinks.links.length, 2);
    assert.ok(fixture.result.restApiLinks.links.every((link) => link.openApiOperationIds.includes('listItems')));
    assert.ok(fixture.result.restApiLinks.links.every((link) => link.openApiOperationIds.includes('listItemsYaml')));
    assert.ok(fixture.result.restApiLinks.links.some((link) => link.operationIdMatched));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: incomplete FastAPI prefix is inferred and unsupported decorators are ignored', async () => {
  const fixture = await analyze({
    'web/items.ts': `export const load = () => fetch('/items');`,
    'api/main.py': `from fastapi import FastAPI, APIRouter\napp = FastAPI()\nrouter = APIRouter(prefix=api_prefix)\napp.include_router(router)\n@router.get('/items')\ndef list_items(): return []`,
    'other/routes.py': `@app.get('/not-fastapi')\ndef fake(): return None`,
  });
  try {
    assert.equal(fixture.result.restApiLinks.links.length, 1);
    assert.equal(fixture.result.restApiLinks.links[0].resolutionStatus, 'inferred');
    assert.equal(fixture.result.restApiLinks.routes.some((route) => route.path === '/not-fastapi'), false);
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: existing GraphQL linker still reports operation links', async () => {
  const fixture = await analyze({
    'web/ops.ts': `const GET = gql\`query GetItems { listItems { id } }\`;`,
    'api/schema.py': `import strawberry\n@strawberry.type\nclass Query:\n    @strawberry.field\n    def list_items(self): return []\nschema = strawberry.Schema(query=Query)`,
  });
  try {
    assert.ok(fixture.result.crossLanguageLinks.links.length > 0);
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14: REST execution path reaches Python service and persistence without looping on cycles', async () => {
  const fixture = await analyze({
    'web/items.ts': `export function loadItems() { return fetch('/items'); }`,
    'api/main.py': `from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef get_items():\n    return load_items()\ndef load_items():\n    return query_items()\ndef query_items():\n    db.query('SELECT id FROM items')\n    return load_items()`,
  });
  try {
    const session = { ...fixture.session, ...fixture.result };
    const trace = traceRepositoryDataFlow(session, 'load items GET /items');
    const steps = trace.paths.flatMap((item) => item.steps);
    assert.ok(steps.some((step) => step.operationType === 'api_route'));
    assert.ok(steps.some((step) => step.symbolName === 'query_items'));
    assert.ok(steps.some((step) => step.operationType === 'database_operation'));
    assert.ok(steps.length <= 50);
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14 performance: 250 frontend operations match 250 backend routes through indexed lookup', async (t) => {
  const count = 250;
  const frontend = Array.from({ length: count }, (_item, index) => `export const load${index} = () => apiClient.get('/items/${index}');`).join('\n');
  const backend = `from fastapi import FastAPI\napp = FastAPI()\n` + Array.from({ length: count }, (_item, index) => `@app.get('/items/${index}')\ndef get_${index}():\n    return {}`).join('\n');
  const startedAt = performance.now();
  const fixture = await analyze({ 'web/items.ts': frontend, 'api/main.py': backend });
  const elapsedMs = performance.now() - startedAt;
  try {
    assert.equal(fixture.result.restApiLinks.links.length, count);
    t.diagnostic(`synthetic end-to-end analysis: ${count} frontend calls / ${count} backend routes in ${elapsedMs.toFixed(1)} ms`);
    assert.ok(elapsedMs < 10000);
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});
