import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { askRepositoryAssistant } from '../src/services/repositoryChatService.js';
import { retrieveRepositoryContext } from '../src/services/repositoryContextService.js';

test('M-02: deterministic fallback reports actual summary counts instead of zeros', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-m02-'));
  try {
    await fs.writeFile(path.join(tempDir, 'README.md'), '# Demo API\nA Python API toolkit.\n', 'utf8');
    const session = {
      id: 'm02-session',
      name: 'demo-api',
      source: 'github',
      tempDir,
      discovery: {
        files: [{ relativePath: 'README.md', language: 'markdown', extension: '.md' }],
        languages: { python: 10, markdown: 1 },
      },
      profile: {
        projectName: 'demo-api',
        frameworks: ['Django'],
        topLevelDirs: ['demo_api'],
        entryPoints: [],
      },
      analysis: {
        analyzedFiles: 161,
        functions: 822,
        classes: 1453,
        components: 0,
        routes: 119,
        dependencies: 490,
      },
      graph: { nodes: [], edges: [] },
      parsedFiles: [],
      chatHistory: [],
      traces: new Map(),
      impactAnalyses: new Map(),
    };

    const res = await askRepositoryAssistant(
      session,
      'Explain the architecture of this repository',
      {
        generateText: async () => {
          const err = new Error('Gemini unavailable');
          err.code = 'GEMINI_TIMEOUT';
          throw err;
        },
      }
    );

    assert.equal(res.fallbackUsed, true);
    assert.match(
      res.answer,
      /161 analyzed files, 822 functions, 1453 classes, 0 components, 119 routes, and 490 resolved dependencies/
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('M-09: exact symbol owner ranks above test files and test files do not contaminate non-test queries', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-m09-'));
  try {
    await fs.mkdir(path.join(tempDir, 'pkg'), { recursive: true });
    await fs.mkdir(path.join(tempDir, 'tests/authentication'), { recursive: true });
    await fs.writeFile(
      path.join(tempDir, 'pkg/views.py'),
      'class APIView:\n    def dispatch(self, request):\n        return self.initial(request)\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'pkg/authentication.py'),
      'class SessionAuthentication:\n    def authenticate(self, request):\n        return None\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'pkg/permissions.py'),
      'class IsAuthenticated:\n    def has_permission(self, request, view):\n        return True\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'pkg/exceptions.py'),
      'class PermissionDenied(Exception):\n    pass\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'pkg/request.py'),
      'class Request:\n    def __init__(self, request):\n        self._request = request\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(tempDir, 'tests/authentication/test_authentication.py'),
      'def test_session_authentication_permission_login():\n    pass\n',
      'utf8'
    );

    const session = {
      id: 'm09-session',
      name: 'demo-rest',
      source: 'github',
      tempDir,
      discovery: {
        files: [
          { relativePath: 'pkg/views.py', language: 'python', extension: '.py' },
          { relativePath: 'pkg/authentication.py', language: 'python', extension: '.py' },
          { relativePath: 'pkg/permissions.py', language: 'python', extension: '.py' },
          { relativePath: 'pkg/exceptions.py', language: 'python', extension: '.py' },
          { relativePath: 'pkg/request.py', language: 'python', extension: '.py' },
          { relativePath: 'tests/authentication/test_authentication.py', language: 'python', extension: '.py' },
        ],
      },
      graph: {
        nodes: [
          { id: 'f:views', type: 'file', label: 'views.py', relativePath: 'pkg/views.py', startLine: 1 },
          { id: 'c:APIView', type: 'class', label: 'APIView', relativePath: 'pkg/views.py', startLine: 1 },
          { id: 'f:auth', type: 'file', label: 'authentication.py', relativePath: 'pkg/authentication.py', startLine: 1 },
          { id: 'c:SessionAuth', type: 'class', label: 'SessionAuthentication', relativePath: 'pkg/authentication.py', startLine: 1 },
          { id: 'f:perm', type: 'file', label: 'permissions.py', relativePath: 'pkg/permissions.py', startLine: 1 },
          { id: 'f:exc', type: 'file', label: 'exceptions.py', relativePath: 'pkg/exceptions.py', startLine: 1 },
          { id: 'f:req', type: 'file', label: 'request.py', relativePath: 'pkg/request.py', startLine: 1 },
          { id: 'f:test_auth', type: 'file', label: 'test_authentication.py', relativePath: 'tests/authentication/test_authentication.py', startLine: 1 },
          { id: 'fn:test_auth', type: 'function', label: 'test_session_authentication_permission_login', relativePath: 'tests/authentication/test_authentication.py', startLine: 1 },
          { id: 'r:test_auth', type: 'api_route', label: 'ANY /auth-token', relativePath: 'tests/authentication/test_authentication.py', startLine: 1, metadata: { method: 'ANY', path: '/auth-token' } },
        ],
        edges: [
          { type: 'IMPORTS', source: 'f:test_auth', target: 'f:auth' },
          { type: 'IMPORTS', source: 'f:test_auth', target: 'f:perm' },
        ],
      },
      parsedFiles: [
        { relativePath: 'pkg/views.py', classes: [{ name: 'APIView' }], functions: [{ name: 'dispatch' }], components: [], routes: [] },
        { relativePath: 'pkg/authentication.py', classes: [{ name: 'SessionAuthentication' }], functions: [{ name: 'authenticate' }], components: [], routes: [] },
        { relativePath: 'pkg/permissions.py', classes: [{ name: 'IsAuthenticated' }], functions: [], components: [], routes: [] },
        { relativePath: 'pkg/exceptions.py', classes: [{ name: 'PermissionDenied' }], functions: [], components: [], routes: [] },
        { relativePath: 'pkg/request.py', classes: [{ name: 'Request' }], functions: [], components: [], routes: [] },
        { relativePath: 'tests/authentication/test_authentication.py', classes: [], functions: [{ name: 'test_session_authentication_permission_login' }], components: [], routes: [] },
      ],
      traces: new Map(),
      impactAnalyses: new Map(),
    };

    const ctx = await retrieveRepositoryContext(
      session,
      'How does APIView handle an incoming request, including authentication, permissions, and exception handling?'
    );
    const paths = ctx.sourceExcerpts.map((e) => e.filePath);
    assert.ok(paths.includes('pkg/views.py'), `expected pkg/views.py in ${paths.join(', ')}`);
    assert.ok(
      !paths.includes('tests/authentication/test_authentication.py'),
      `expected test file excluded, got ${paths.join(', ')}`
    );

    const testCtx = await retrieveRepositoryContext(
      session,
      'How are authentication tests written in test_authentication.py?'
    );
    assert.ok(
      testCtx.sourceExcerpts.some((e) => e.filePath === 'tests/authentication/test_authentication.py'),
      'test query should still retrieve test file'
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
