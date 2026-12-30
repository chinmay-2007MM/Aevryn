import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { retrieveRepositoryContext } from '../src/services/repositoryContextService.js';
import { investigateRepositoryBug } from '../src/services/codeInvestigationService.js';

async function createStageIFixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-stage-i-'));
  await fs.mkdir(path.join(dir, 'backend', 'app', 'api', 'routes'), { recursive: true });
  await fs.mkdir(path.join(dir, 'backend', 'app', 'core'), { recursive: true });
  await fs.mkdir(path.join(dir, 'frontend', 'src', 'hooks'), { recursive: true });
  await fs.mkdir(path.join(dir, 'frontend', 'src', 'client'), { recursive: true });
  await fs.mkdir(path.join(dir, 'scripts'), { recursive: true });

  await fs.writeFile(
    path.join(dir, 'README.md'),
    '# DemoFullStack\n\nFastAPI + React full-stack web application template.\n'
  );
  await fs.writeFile(
    path.join(dir, 'compose.yml'),
    'services:\n  db:\n    image: postgres:18\n  backend:\n    depends_on:\n      - db\n'
  );
  await fs.writeFile(
    path.join(dir, 'scripts', 'add_latest_release_date.py'),
    'def update_release_notes():\n    return "ok"\n'
  );
  await fs.writeFile(
    path.join(dir, 'frontend', 'package.json'),
    JSON.stringify({ name: 'demo-fe', dependencies: { react: '^19.0.0', axios: '^1.7.0' } })
  );
  await fs.writeFile(
    path.join(dir, 'frontend', 'src', 'main.tsx'),
    'export const boot = true;\n'
  );
  await fs.writeFile(
    path.join(dir, 'frontend', 'src', 'hooks', 'useAuth.ts'),
    'export function useAuth() { return { login: () => localStorage.getItem("access_token") }; }\n'
  );
  await fs.writeFile(
    path.join(dir, 'frontend', 'src', 'client', 'client.gen.ts'),
    'export const client = { post: () => {}, get: () => {}, delete: () => {} };\n'
  );
  await fs.writeFile(
    path.join(dir, 'frontend', 'src', 'client', 'sdk.gen.ts'),
    [
      'import { client } from "./client.gen";',
      'export class LoginService {',
      '  public static loginAccessToken(options: any) {',
      '    return (options.client ?? client).post({ url: "/api/v1/login/access-token", ...options });',
      '  }',
      '  public static recoverPassword(options: any) {',
      '    return (options.client ?? client).post({ url: "/api/v1/password-recovery/{email}", ...options });',
      '  }',
      '}',
      'export class ItemsService {',
      '  public static readItems(options: any) {',
      '    return (options.client ?? client).get({ url: "/api/v1/items/", ...options });',
      '  }',
      '  public static createItem(options: any) {',
      '    return (options.client ?? client).post({ url: "/api/v1/items/", ...options });',
      '  }',
      '  public static deleteItem(options: any) {',
      '    return (options.client ?? client).delete({ url: "/api/v1/items/{id}", ...options });',
      '  }',
      '}',
    ].join('\n')
  );
  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'core', 'security.py'),
    'def create_access_token(sub: str) -> str:\n    return sub\n\ndef verify_password(plain: str, hashed: str) -> bool:\n    return plain == hashed\n'
  );
  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'core', 'db.py'),
    'from sqlmodel import create_engine\nengine = create_engine("postgresql://localhost/app")\n'
  );
  // Make models.py > 75 lines with class Item near the bottom (~line 87) to reproduce RA-05 truncation
  const modelLines = ['from sqlmodel import SQLModel, Field', 'class User(SQLModel, table=True):', '    id: int = Field(primary_key=True)'];
  for (let i = 0; i < 82; i += 1) {
    modelLines.push(`# schema documentation comment line ${i + 1}`);
  }
  modelLines.push('class Item(SQLModel, table=True):');
  modelLines.push('    id: int = Field(primary_key=True)');
  modelLines.push('    owner_id: int = Field(foreign_key="user.id")');
  await fs.writeFile(path.join(dir, 'backend', 'app', 'models.py'), modelLines.join('\n'));

  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'api', 'deps.py'),
    'from typing import Annotated\nfrom fastapi import Depends\ndef get_db():\n    yield None\nSessionDep = Annotated[object, Depends(get_db)]\n'
  );
  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'api', 'routes', 'login.py'),
    [
      'from fastapi import APIRouter',
      'from app.core import security',
      'router = APIRouter()',
      '@router.post("/login/access-token")',
      'def login_access_token():',
      '    return security.create_access_token("u1")',
      '@router.post("/password-recovery/{email}")',
      'def recover_password(email: str):',
      '    return {"email": email}',
    ].join('\n')
  );
  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'api', 'routes', 'items.py'),
    [
      'from fastapi import APIRouter',
      'router = APIRouter(prefix="/items")',
      '@router.get("/")',
      'def read_items():',
      '    return []',
      '@router.post("/")',
      'def create_item(body: dict):',
      '    return body',
      '@router.delete("/{id}")',
      'def delete_item(id: int):',
      '    return {"deleted": id}',
    ].join('\n')
  );
  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'api', 'routes', 'users.py'),
    'from fastapi import APIRouter\nrouter = APIRouter(prefix="/users")\n@router.get("/")\ndef read_users():\n    return []\n'
  );
  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'api', 'routes', 'utils.py'),
    'from fastapi import APIRouter\nrouter = APIRouter(prefix="/utils")\n@router.get("/health")\ndef health():\n    return True\n'
  );
  await fs.writeFile(
    path.join(dir, 'backend', 'pyproject.toml'),
    '[project]\nname = "demo-fs"\nrequires-python = ">=3.11"\ndependencies = ["fastapi>=0.115", "sqlmodel>=0.0.22"]\n'
  );
  await fs.writeFile(path.join(dir, 'backend', 'app', '__init__.py'), '');
  await fs.writeFile(path.join(dir, 'backend', 'app', 'api', '__init__.py'), '');
  await fs.writeFile(path.join(dir, 'backend', 'app', 'api', 'routes', '__init__.py'), '');
  await fs.writeFile(path.join(dir, 'backend', 'app', 'core', '__init__.py'), '');
  await fs.writeFile(
    path.join(dir, 'backend', 'app', 'main.py'),
    [
      'from fastapi import FastAPI',
      'from app.api.routes import login, items, users, utils',
      'app = FastAPI()',
      'app.include_router(login.router, prefix="/api/v1")',
      'app.include_router(items.router, prefix="/api/v1")',
      'app.include_router(users.router, prefix="/api/v1")',
      'app.include_router(utils.router, prefix="/api/v1")',
    ].join('\n')
  );

  const discovery = await discoverRepositoryFiles(dir);
  const session = { id: 'stage-i-sess', name: 'demo-fs', source: 'local', tempDir: dir, repoDir: dir, discovery };
  const result = await analyzeRepositorySession(session);
  Object.assign(session, {
    graph: result.graph,
    analysis: result.summary,
    profile: result.profile,
    parsedFiles: result.parsedFiles,
    architectureSignals: result.architectureSignals,
    crossLanguageLinks: result.crossLanguageLinks,
    restApiLinks: result.restApiLinks,
    resolutionContext: result.resolutionContext,
  });
  return { session, dir };
}

test('Stage I-A: auth query with inflections ("logs in", "credentials") retrieves useAuth.ts and core/security.py', async () => {
  const { session, dir } = await createStageIFixture();
  try {
    const ctx = await retrieveRepositoryContext(
      session,
      'Explain how a user logs in. Which files handle the request, how are credentials verified, and how is authentication represented?'
    );
    const paths = ctx.sourceExcerpts.map((e) => e.filePath);
    assert.ok(paths.includes('frontend/src/hooks/useAuth.ts'), `Missing useAuth.ts in ${paths.join(', ')}`);
    assert.ok(paths.includes('backend/app/core/security.py'), `Missing core/security.py in ${paths.join(', ')}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stage I-B: database query retrieves complete Item model class (past line 77) and core/db.py', async () => {
  const { session, dir } = await createStageIFixture();
  try {
    const ctx = await retrieveRepositoryContext(
      session,
      'Which models exist, how are they related, and how does the application establish and use database sessions?'
    );
    const modelsEx = ctx.sourceExcerpts.find((e) => e.filePath === 'backend/app/models.py');
    assert.ok(modelsEx, 'Expected backend/app/models.py in excerpts');
    assert.ok(modelsEx.content.includes('class Item(SQLModel, table=True):'), 'models.py excerpt must include Item class');
    assert.ok(modelsEx.lineEnd >= 88, `Expected lineEnd >= 88, got ${modelsEx.lineEnd}`);
    assert.ok(
      ctx.sourceExcerpts.some((e) => e.filePath === 'backend/app/core/db.py'),
      `Expected core/db.py in ${ctx.sourceExcerpts.map((e) => e.filePath).join(', ')}`
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stage I-C: Bug Investigator narrows REST executionPaths to exact method + path', async () => {
  const { session, dir } = await createStageIFixture();
  try {
    const bug1 = await investigateRepositoryBug(
      session,
      {
        description: 'Investigate the login flow and credential verification.',
        endpoint: '/api/v1/login/access-token',
        method: 'POST',
      },
      { geminiDeps: { apiKey: '' } }
    );
    const b1Targets = bug1.executionPaths.map((p) => p.steps[0]?.symbol);
    assert.deepEqual(b1Targets, ['POST /api/v1/login/access-token']);

    const bug2 = await investigateRepositoryBug(
      session,
      {
        description: 'Trace an invalid item-creation request.',
        endpoint: '/api/v1/items/',
        method: 'POST',
      },
      { geminiDeps: { apiKey: '' } }
    );
    const b2Targets = bug2.executionPaths.map((p) => p.steps[0]?.symbol);
    assert.deepEqual(b2Targets, ['POST /api/v1/items']);

    const bug3 = await investigateRepositoryBug(
      session,
      {
        description: 'Trace database failure during item listing.',
        endpoint: '/api/v1/items/',
        method: 'GET',
      },
      { geminiDeps: { apiKey: '' } }
    );
    const b3Targets = bug3.executionPaths.map((p) => p.steps[0]?.symbol);
    assert.deepEqual(b3Targets, ['GET /api/v1/items']);

    // Unknown explicit endpoint must NOT dump sibling routes from the same file
    const bugMissing = await investigateRepositoryBug(
      session,
      {
        description: 'Trace a nonexistent item endpoint.',
        endpoint: '/api/v1/items/nonexistent-action',
        method: 'PATCH',
      },
      { geminiDeps: { apiKey: '' } }
    );
    assert.equal(bugMissing.executionPaths.length, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stage I-D: broad overview prioritizes architecture/Compose over maintenance scripts', async () => {
  const { session, dir } = await createStageIFixture();
  try {
    const ctx = await retrieveRepositoryContext(
      session,
      'What does this repository build? Explain its purpose, major capabilities, technology stack, and how the main parts fit together.'
    );
    const paths = ctx.sourceExcerpts.map((e) => e.filePath);
    assert.ok(!paths.includes('scripts/add_latest_release_date.py'), `Utility script should not displace core files: ${paths.join(', ')}`);
    assert.ok(paths.includes('compose.yml'), `Expected compose.yml in broad overview: ${paths.join(', ')}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
