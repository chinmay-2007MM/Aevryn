import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { parsePythonSourceContent } from '../src/services/pythonParserService.js';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { analyzeChangeImpact } from '../src/services/changeImpactService.js';
import { traceRepositoryDataFlow } from '../src/services/dataFlowTracingService.js';

async function createFastApiFixtureSession() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-py-stage-abc-'));

  await fs.mkdir(path.join(dir, 'backend', 'app', 'api', 'routes'), { recursive: true });
  await fs.mkdir(path.join(dir, 'backend', 'app', 'core'), { recursive: true });

  await fs.writeFile(
    path.join(dir, 'backend', 'pyproject.toml'),
    [
      '[project]',
      'name = "demo-fastapi"',
      'requires-python = ">=3.11"',
      'dependencies = ["fastapi>=0.115", "sqlmodel>=0.0.22"]',
    ].join('\n')
  );
  await fs.writeFile(path.join(dir, 'backend', 'app', '__init__.py'), '');
  await fs.writeFile(path.join(dir, 'backend', 'app', 'api', '__init__.py'), '');
  await fs.writeFile(path.join(dir, 'backend', 'app', 'api', 'routes', '__init__.py'), '');
  await fs.writeFile(path.join(dir, 'backend', 'app', 'core', '__init__.py'), '');

  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'core', 'security.py'),
    [
      'import uuid',
      'def create_access_token(subject: str) -> str:',
      '    return f"tok:{subject}:{uuid.uuid4()}"',
    ].join('\n')
  );

  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'crud.py'),
    [
      'def get_user_by_email(*, email: str):',
      '    return {"email": email}',
      '',
      'def authenticate(*, email: str, password: str):',
      '    user = get_user_by_email(email=email)',
      '    if not user:',
      '        return None',
      '    return user',
    ].join('\n')
  );

  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'api', 'deps.py'),
    [
      'from typing import Annotated',
      'from fastapi import Depends',
      '',
      'def get_db():',
      '    yield "session"',
      '',
      'SessionDep = Annotated[object, Depends(get_db)]',
      '',
      'def get_current_user(session: SessionDep):',
      '    return {"id": 1}',
      '',
      'CurrentUser = Annotated[dict, Depends(get_current_user)]',
      '',
      'def get_current_active_superuser(current_user: CurrentUser):',
      '    return current_user',
    ].join('\n')
  );

  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'api', 'routes', 'login.py'),
    [
      'from typing import Annotated',
      'from fastapi import APIRouter, Depends',
      'from app import crud',
      'from app.core import security',
      'from app.api.deps import CurrentUser, SessionDep, get_current_active_superuser',
      '',
      'router = APIRouter(tags=["login"])',
      '',
      '@router.post("/login/access-token")',
      'def login_access_token(',
      '    session: SessionDep,',
      '    form_data: Annotated[object, Depends()],',
      '    note: str = "paren)inside string",',
      ') -> dict:',
      '    user = crud.authenticate(email="a@b.com", password="pw")',
      '    return {"access_token": security.create_access_token(user["email"])}',
      '',
      '@router.post(',
      '    "/admin-only",',
      '    dependencies=[Depends(get_current_active_superuser)],',
      ')',
      'def admin_action(',
      '    *,',
      '    current_user: CurrentUser,',
      '    label: str = "ok",',
      ') -> dict:',
      '    return {"ok": True}',
      '',
      '@router.get("/ping")',
      'def ping():',
      '    return {"pong": True}',
    ].join('\n')
  );

  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'api', 'routes', 'items.py'),
    [
      'from fastapi import APIRouter',
      'from app.api.deps import CurrentUser, SessionDep',
      '',
      'router = APIRouter(prefix="/items", tags=["items"])',
      '',
      '@router.post("/")',
      'async def create_item(',
      '    *,',
      '    session: SessionDep,',
      '    current_user: CurrentUser,',
      '    item_in: dict,',
      ') -> dict:',
      '    return {"created": True}',
    ].join('\n')
  );

  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'main.py'),
    [
      'from fastapi import FastAPI',
      'from app.api.routes import items, login',
      'app = FastAPI()',
      'app.include_router(login.router, prefix="/api/v1")',
      'app.include_router(items.router, prefix="/api/v1")',
    ].join('\n')
  );

  const discovery = await discoverRepositoryFiles(dir);
  const session = {
    id: 'test-py-abc',
    name: 'demo-fastapi',
    source: 'local',
    tempDir: dir,
    repoDir: dir,
    discovery,
  };
  const result = await analyzeRepositorySession(session);
  Object.assign(session, {
    graph: result.graph,
    analysis: result.summary,
    profile: result.profile,
    parsedFiles: result.parsedFiles,
    architectureSignals: result.architectureSignals,
    crossLanguageLinks: result.crossLanguageLinks,
  });

  return { session, result, dir };
}

test('Stage A: multiline Python def / async def signatures preserve params, bounds, and body callerScope', () => {
  const source = [
    'from fastapi import APIRouter, Depends',
    'router = APIRouter()',
    '@router.post("/submit")',
    'async def submit_order(',
    '    *,',
    '    item_id: int,  # inline comment with ) paren',
    '    label: str = "a,b(c)d",',
    '    dep: object = Depends(check_auth),',
    ') -> dict[str, str]:',
    '    helper(item_id)',
    '    return {"ok": label}',
    '',
    'def single_line(x: int) -> int:',
    '    return x',
  ].join('\n');

  const parsed = parsePythonSourceContent('backend/app/routes.py', source);
  assert.equal(parsed.ok, true);
  assert.deepEqual(
    parsed.functions.map((f) => f.name),
    ['submit_order', 'single_line']
  );

  const submit = parsed.functions[0];
  assert.equal(submit.isAsync, true);
  assert.equal(submit.startLine, 4);
  assert.equal(submit.endLine, 11);
  assert.deepEqual(submit.params, ['*', 'item_id', 'label', 'dep']);

  const helperCall = parsed.calls.find((c) => c.callee === 'helper');
  assert.ok(helperCall, 'helper call inside multiline function body must be captured');
  assert.equal(helperCall.caller, 'submit_order');
  assert.equal(helperCall.callerScope?.kind, 'function');
  assert.equal(helperCall.callerScope?.name, 'submit_order');
  assert.equal(helperCall.callerScope?.startLine, 4);
});

test('Stage A & B: multiline handlers dispatch routes, Python cross-file calls resolve locally, and FastAPI Depends links resolve', async () => {
  const { session, result, dir } = await createFastApiFixtureSession();
  try {
    const nodeById = new Map(result.graph.nodes.map((n) => [n.id, n]));
    const fnNames = new Set(result.graph.nodes.filter((n) => n.type === 'function').map((n) => n.label));
    for (const expected of ['login_access_token', 'admin_action', 'ping', 'create_item']) {
      assert.ok(fnNames.has(expected), `Expected function node for ${expected}`);
    }

    // All 4 routes must have ROUTE_DISPATCHES_TO edges
    const routes = result.graph.nodes.filter((n) => n.type === 'api_route');
    const dispatchEdges = result.graph.edges.filter((e) => e.type === 'ROUTE_DISPATCHES_TO');
    assert.equal(routes.length, 4);
    assert.equal(dispatchEdges.length, 4);

    // Cross-file Python call login_access_token -> crud.authenticate must be resolved (NOT external)
    const callEdges = result.graph.edges.filter((e) => e.type === 'CALLS');
    const authCall = callEdges.find(
      (e) =>
        e.sourcePath === 'backend/app/api/routes/login.py' &&
        e.targetPath === 'backend/app/crud.py' &&
        nodeById.get(e.target)?.label === 'authenticate'
    );
    assert.ok(authCall, 'Expected resolved CALLS edge from login.py to crud.authenticate');
    assert.equal(nodeById.get(authCall.callerNodeId)?.label, 'login_access_token');
    assert.equal(authCall.resolutionStatus, 'resolved');

    // Cross-file Python call login_access_token -> security.create_access_token
    const tokenCall = callEdges.find(
      (e) =>
        e.sourcePath === 'backend/app/api/routes/login.py' &&
        e.targetPath === 'backend/app/core/security.py' &&
        nodeById.get(e.target)?.label === 'create_access_token'
    );
    assert.ok(tokenCall, 'Expected resolved CALLS edge from login.py to security.create_access_token');
    assert.equal(nodeById.get(tokenCall.callerNodeId)?.label, 'login_access_token');

    // FastAPI Annotated alias CurrentUser -> Depends(get_current_user)
    const gcuFromCreateItem = callEdges.find(
      (e) =>
        e.sourcePath === 'backend/app/api/routes/items.py' &&
        nodeById.get(e.callerNodeId)?.label === 'create_item' &&
        nodeById.get(e.target)?.label === 'get_current_user'
    );
    assert.ok(gcuFromCreateItem, 'Expected create_item -> get_current_user edge via CurrentUser alias');
    assert.equal(gcuFromCreateItem.resolutionEvidence, 'fastapi_annotated_alias_depends');

    // Multiline decorator dependencies=[Depends(get_current_active_superuser)]
    const superuserFromAdmin = callEdges.find(
      (e) =>
        e.sourcePath === 'backend/app/api/routes/login.py' &&
        nodeById.get(e.callerNodeId)?.label === 'admin_action' &&
        nodeById.get(e.target)?.label === 'get_current_active_superuser'
    );
    assert.ok(superuserFromAdmin, 'Expected admin_action -> get_current_active_superuser edge');
    assert.equal(superuserFromAdmin.resolutionEvidence, 'fastapi_decorator_depends');

    // External stdlib/declared packages remain classified external (not misclassified local)
    const pkgLabels = new Set(
      result.graph.nodes.filter((n) => n.type === 'external_package').map((n) => n.label)
    );
    assert.ok(pkgLabels.has('fastapi'));
    assert.ok(pkgLabels.has('uuid'));

    // Data-Flow discovers multiline create_item handler
    const dfCreate = traceRepositoryDataFlow(session, 'backend/app/api/routes/items.py:create_item');
    assert.notEqual(dfCreate.targetResolution?.status, 'unresolved');

    // Time Machine discovers login_access_token, authenticate callers, and get_current_user dependents
    const tmLogin = analyzeChangeImpact(session, { type: 'symbol', value: 'login_access_token' });
    assert.equal(tmLogin.target?.label, 'login_access_token');

    const tmAuth = analyzeChangeImpact(session, { type: 'symbol', value: 'authenticate' });
    assert.ok(
      tmAuth.directDependents.some((d) => d.label === 'login_access_token'),
      'Expected login_access_token in authenticate directDependents'
    );
    assert.ok(
      tmAuth.affectedRoutes.some((r) => r.label.includes('/login/access-token')),
      'Expected POST /api/v1/login/access-token in authenticate affectedRoutes'
    );

    const tmGcu = analyzeChangeImpact(session, { type: 'symbol', value: 'get_current_user' });
    assert.ok(
      tmGcu.directDependents.some((d) => d.label === 'create_item'),
      'Expected create_item in get_current_user directDependents'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stage C: Time Machine keeps BFS traversal completion distinct from incomplete dependency graph', async () => {
  const { session, dir } = await createFastApiFixtureSession();
  try {
    // Force an incomplete dependency graph on an isolated target with zero dependents
    session.analysis = {
      ...session.analysis,
      completeness: {
        ...session.analysis.completeness,
        dependencyGraph: {
          complete: false,
          reasons: ['unresolved_imports', 'unresolved_call_sites'],
        },
      },
    };

    const tmPing = analyzeChangeImpact(session, { type: 'symbol', value: 'ping' });
    // BFS budget itself was not exhausted:
    assert.equal(tmPing.traversal.complete, true);
    assert.equal(tmPing.traversal.scope, 'bfs_budget_only');
    assert.equal(tmPing.traversal.truncated, false);
    // Overall graph/impact completeness MUST clearly be false:
    assert.equal(tmPing.traversal.graphComplete, false);
    assert.equal(tmPing.traversal.impactComplete, false);
    assert.equal(tmPing.impactCompleteness.complete, false);
    assert.equal(tmPing.impactCompleteness.status, 'incomplete_analysis');
    assert.equal(tmPing.analysisCompleteness.complete, false);
    assert.ok(tmPing.impactCompleteness.reasons.includes('unresolved_imports'));
    assert.ok(
      tmPing.riskAssessment.uncertainty.some((u) => /incomplete|unresolved/i.test(u)),
      'riskAssessment.uncertainty must disclose incomplete graph'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
