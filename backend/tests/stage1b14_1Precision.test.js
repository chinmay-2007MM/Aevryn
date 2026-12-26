import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';

async function analyze(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-1b14-1-'));
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content, 'utf8');
  }
  const discovery = await discoverRepositoryFiles(root);
  const session = { id: 'stage-1b14-1', name: 'synthetic', source: 'test', tempDir: root, discovery };
  return { root, result: await analyzeRepositorySession(session) };
}

test('Stage 1B.14.1: Hey API request objects, Axios config objects, and static config variables resolve', async () => {
  const fixture = await analyze({
    'web/sdk.ts': [
      "const apiClient = createClient();",
      "const listOptions = { url: '/items' };",
      "const saveOptions = { url: '/items', body: { title: 'x' } };",
      "export const direct = () => apiClient.get({ url: '/items' });",
      'export const variable = () => apiClient.get(listOptions);',
      'export const create = () => apiClient.post(saveOptions);',
      "export const request = () => apiClient.request({ method: 'GET', url: '/items' });",
      "export const axiosRequest = () => axios({ method: 'GET', url: '/items' });",
    ].join('\n'),
    'api/main.py': "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef list_items(): return []\n@app.post('/items')\ndef create_item(): return {}\n",
  });
  try {
    assert.equal(fixture.result.restApiLinks.calls.length, 5);
    assert.equal(fixture.result.restApiLinks.links.length, 5, JSON.stringify(fixture.result.restApiLinks.unresolved));
    assert.ok(fixture.result.restApiLinks.links.every((link) => link.frontendEvidence?.urlExpression));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14.1: multiline FastAPI decorators preserve line ranges and handlers', async () => {
  const fixture = await analyze({
    'web/sdk.ts': "export const read = (client) => client.get({ url: '/users/' });\nexport const create = (client) => client.post({ url: '/users/' });",
    'api/main.py': [
      'from fastapi import FastAPI',
      'app = FastAPI()',
      '@app.get(',
      "    '/users/',",
      '    response_model=list,',
      ')',
      'def read_users(): return []',
      '@app.post(',
      "    '/users/',",
      '    response_model=dict,',
      ')',
      'async def create_user(): return {}',
    ].join('\n'),
  });
  try {
    const routes = fixture.result.restApiLinks.routes;
    assert.deepEqual(routes.map((route) => route.handlerName), ['read_users', 'create_user']);
    assert.ok(routes.every((route) => route.decoratorEndLine > route.line));
    assert.equal(fixture.result.restApiLinks.links.length, 2);
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14.1: nested FastAPI prefixes resolve settings and parameter names by route shape', async () => {
  const fixture = await analyze({
    'web/sdk.ts': "export const read = (client) => client.get({ url: '/api/v1/v2/items/{item_id}' });",
    'api/main.py': [
      'from fastapi import FastAPI',
      'from api.routes import api_router',
      'from api.settings import settings',
      'app = FastAPI()',
      'app.include_router(api_router, prefix=settings.API_V1_STR)',
    ].join('\n'),
    'api/routes.py': [
      'from fastapi import APIRouter',
      'from api.items import router as items_router',
      'api_router = APIRouter()',
      "api_router.include_router(items_router, prefix='/v2')",
    ].join('\n'),
    'api/items.py': [
      'from fastapi import APIRouter',
      "router = APIRouter(prefix='/items')",
      "@router.get('/{item_id}')",
      'def read_item(item_id: str): return {}',
    ].join('\n'),
    'api/settings.py': "class Settings:\n    API_V1_STR: str = '/api/v1'\nsettings = Settings()\n",
  });
  try {
    const route = fixture.result.restApiLinks.routes.find((item) => item.handlerName === 'read_item');
    assert.equal(route?.fullPath, '/api/v1/v2/items/{item_id}', JSON.stringify(fixture.result.restApiLinks.routes));
    assert.equal(route?.prefixSources?.length, 3);
    assert.equal(fixture.result.restApiLinks.links[0]?.resolutionStatus, 'confirmed');
    assert.equal(fixture.result.restApiLinks.links[0]?.pathCompatibility, 'exact_normalized_template');
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14.1: dynamic JavaScript paths remain unresolved and unlike route templates do not match', async () => {
  const fixture = await analyze({
    'web/sdk.ts': [
      'export const dynamic = (client, id) => client.get({ url: `/items/${id}` });',
      "export const different = (client) => client.get({ url: '/items/{id}/history' });",
    ].join('\n'),
    'api/main.py': "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items/{item_id}')\ndef get_item(item_id: int): return {}\n",
  });
  try {
    assert.equal(fixture.result.restApiLinks.links.length, 0);
    assert.equal(fixture.result.restApiLinks.unresolved.length, 2);
    assert.ok(fixture.result.restApiLinks.unresolved.every((call) => call.resolutionStatus === 'unresolved'));
    assert.ok(fixture.result.restApiLinks.unresolved.some((call) => String(call.rawUrl).includes('${id}')));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14.1: environment-dependent FastAPI route links stay inferred with their condition', async () => {
  const fixture = await analyze({
    'web/sdk.ts': "export const create = (client) => client.post({ url: '/api/private/users/' });",
    'api/main.py': [
      'from fastapi import FastAPI',
      'from api.routes import api_router',
      'app = FastAPI()',
      "app.include_router(api_router, prefix='/api')",
    ].join('\n'),
    'api/routes.py': [
      'from fastapi import APIRouter',
      'from api.private_routes import private_router',
      'api_router = APIRouter()',
      "if settings.FASTAPI_ENV == 'development':",
      "    api_router.include_router(private_router, prefix='/private')",
    ].join('\n'),
    'api/private_routes.py': "from fastapi import APIRouter\nprivate_router = APIRouter()\n@private_router.post('/users/')\ndef create_user(): return {}\n",
  });
  try {
    const link = fixture.result.restApiLinks.links[0];
    assert.equal(link?.resolutionStatus, 'inferred', JSON.stringify(fixture.result.restApiLinks));
    assert.deepEqual(link?.environmentConditions, ["settings.FASTAPI_ENV == 'development'"]);
    assert.ok(link?.missingLinks.some((item) => /environment condition/.test(item)));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.14.1: base URL evidence and conditional origin are retained as inferred', async () => {
  const fixture = await analyze({
    'web/client.ts': [
      'const apiClient = createClient();',
      "apiClient.setConfig({ baseURL: import.meta.env.VITE_API_URL ?? '' });",
      "export const list = () => apiClient.get({ url: '/items' });",
    ].join('\n'),
    'api/main.py': "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/items')\ndef list_items(): return []\n",
  });
  try {
    const link = fixture.result.restApiLinks.links[0];
    assert.equal(link?.resolutionStatus, 'inferred');
    assert.match(link?.frontendEvidence?.baseUrlExpression || '', /import\.meta\.env\.VITE_API_URL/);
    assert.ok(link?.missingLinks.some((item) => /origin could not be verified/.test(item)));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});
