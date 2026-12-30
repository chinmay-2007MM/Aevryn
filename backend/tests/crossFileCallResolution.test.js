import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';
import { analyzeChangeImpact } from '../src/services/changeImpactService.js';

async function withAnalyzedFixture(files, run) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-cross-file-call-'));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(rootDir, ...relativePath.split('/'));
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content, 'utf8');
    }

    const discovery = await discoverRepositoryFiles(rootDir);
    const baseSession = {
      id: `cross-file-call-${path.basename(rootDir)}`,
      name: 'isolated-call-fixture',
      source: 'test',
      tempDir: rootDir,
      discovery,
    };
    const analysis = await analyzeRepositorySession(baseSession);
    const session = { ...baseSession, ...analysis, analysis };
    await run({ analysis, session });
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
}

function callEdgeFor(analysis, sourcePath, targetPath, targetLabel) {
  const target = analysis.graph.nodes.find((node) =>
    node.type === 'function' && node.relativePath === targetPath && node.label === targetLabel
  );
  assert.ok(target, `expected function node ${targetPath}:${targetLabel}`);
  const edge = analysis.graph.edges.find((item) =>
    item.type === 'CALLS' && item.sourcePath === sourcePath && item.target === target.id
  );
  assert.ok(edge, `expected CALLS edge from ${sourcePath} to ${targetPath}:${targetLabel}`);
  return { edge, target };
}

function assertResolvedCaller(analysis, sourcePath, targetPath, targetLabel, callerLabel) {
  const { edge, target } = callEdgeFor(analysis, sourcePath, targetPath, targetLabel);
  const caller = analysis.graph.nodes.find((node) =>
    node.id === edge.callerNodeId && node.label === callerLabel
  );
  assert.ok(caller, `expected source-backed caller node ${callerLabel}`);
  assert.equal(edge.resolutionStatus, 'resolved');
  assert.ok(Number.isInteger(edge.line));
  assert.equal(edge.sourcePath, sourcePath);
  assert.equal(edge.targetPath, targetPath);
  assert.equal(edge.targetLine, target.startLine);
  return { edge, caller, target };
}

test('Call resolution: named import through Phase A referenced alias', async () => {
  await withAnalyzedFixture({
    'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }),
    'tsconfig.app.json': JSON.stringify({
      compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } },
      include: ['src/**/*'],
    }),
    'src/api.ts': 'export function getChat() { return {}; }',
    'src/client.ts': "import { getChat } from '@/api';\nexport function loadChat() { return getChat(); }",
  }, ({ analysis, session }) => {
    const { caller } = assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getChat', 'loadChat');
    const impact = analyzeChangeImpact(session, { type: 'symbol', value: 'getChat' });
    assert.ok(impact.directDependents.some((item) => item.id === caller.id));
  });
});

test('Call resolution: follows an aliased named import to its exported definition', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function getChat() { return {}; }',
    'src/client.ts': "import { getChat as requestChat } from './api';\nexport function loadChat() { return requestChat(); }",
  }, ({ analysis }) => {
    const { edge, caller } = assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getChat', 'loadChat');
    assert.equal(edge.evidence, 'requestChat() -> getChat via named import from ./api');
    assert.equal(edge.callerNodeId, caller.id);
  });
});

test('Call resolution: resolves a namespace property call through the named export', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function getModels() { return []; }',
    'src/client.ts': "import * as api from './api';\nexport function loadModels() { return api.getModels(); }",
  }, ({ analysis }) => {
    assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getModels', 'loadModels');
  });
});

test('Call resolution: resolves a default-import property exposed by a static default object', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'function getModels() { return []; }\nexport default { getModels };',
    'src/client.ts': "import api from './api';\nexport function loadModels() { return api.getModels(); }",
  }, ({ analysis }) => {
    assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getModels', 'loadModels');
  });
});

test('Call resolution: resolves a default import to a default-exported function', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export default function getChat() { return {}; }',
    'src/client.ts': "import getChat from './api';\nexport function loadChat() { return getChat(); }",
  }, ({ analysis }) => {
    assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getChat', 'loadChat');
  });
});

test('Call resolution: preserves multiple aliases imported from one module', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function getChat() { return {}; }\nexport function getModels() { return []; }',
    'src/client.ts': "import { getChat as requestChat, getModels as requestModels } from './api';\nexport function load() { requestChat(); return requestModels(); }",
  }, ({ analysis }) => {
    assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getChat', 'load');
    assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getModels', 'load');
    const calls = analysis.graph.edges.filter((edge) => edge.type === 'CALLS' && edge.sourcePath === 'src/client.ts');
    assert.equal(calls.length, 2);
    assert.equal(new Set(calls.map((edge) => edge.id)).size, 2);
  });
});

test('Call resolution: resolves a namespace re-export only through its declared module', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function getModels() { return []; }',
    'src/barrel.ts': "export * as api from './api';",
    'src/client.ts': "import { api } from './barrel';\nexport function loadModels() { return api.getModels(); }",
  }, ({ analysis }) => {
    assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getModels', 'loadModels');
  });
});

test('Call resolution: follows local export aliases and a multi-file re-export chain', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'function getChat() { return {}; }\nexport { getChat as chat };',
    'src/barrel-one.ts': "export { chat as requestChat } from './api';",
    'src/barrel-two.ts': "export { requestChat as startChat } from './barrel-one';",
    'src/client.ts': "import { startChat } from './barrel-two';\nexport function loadChat() { return startChat(); }",
  }, ({ analysis }) => {
    assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getChat', 'loadChat');
  });
});

test('Call resolution: stops cyclic re-exports without creating a call edge', async () => {
  await withAnalyzedFixture({
    'src/one.ts': "export { getChat } from './two';",
    'src/two.ts': "export { getChat } from './one';",
    'src/client.ts': "import { getChat } from './one';\nexport function loadChat() { return getChat(); }",
  }, ({ analysis }) => {
    assert.equal(analysis.graph.edges.some((edge) => edge.type === 'CALLS' && edge.sourcePath === 'src/client.ts'), false);
    assert.ok(analysis.unresolvedCallSites.some((site) =>
      site.sourcePath === 'src/client.ts' && site.status === 'unresolved' && site.reason === 'cyclic_reexport'
    ));
  });
});

test('Call resolution: records a missing export as unresolved instead of guessing', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function other() { return 1; }',
    'src/client.ts': "import { getChat } from './api';\nexport function loadChat() { return getChat(); }",
  }, ({ analysis }) => {
    assert.equal(analysis.graph.edges.some((edge) => edge.type === 'CALLS' && edge.sourcePath === 'src/client.ts'), false);
    assert.ok(analysis.unresolvedCallSites.some((site) =>
      site.sourcePath === 'src/client.ts' && site.status === 'unresolved' && site.reason === 'missing_export'
    ));
  });
});

test('Call resolution: keeps colliding star re-exports ambiguous', async () => {
  await withAnalyzedFixture({
    'src/one.ts': 'export function getChat() { return 1; }',
    'src/two.ts': 'export function getChat() { return 2; }',
    'src/barrel.ts': "export * from './one';\nexport * from './two';",
    'src/client.ts': "import { getChat } from './barrel';\nexport function loadChat() { return getChat(); }",
  }, ({ analysis }) => {
    assert.equal(analysis.graph.edges.some((edge) => edge.type === 'CALLS' && edge.sourcePath === 'src/client.ts'), false);
    assert.ok(analysis.unresolvedCallSites.some((site) =>
      site.sourcePath === 'src/client.ts' && site.status === 'ambiguous' && site.reason === 'ambiguous_export'
    ));
  });
});

test('Call resolution: same-named functions in unrelated modules are not substituted', async () => {
  await withAnalyzedFixture({
    'src/one.ts': 'export function getChat() { return "one"; }',
    'src/two.ts': 'export function getChat() { return "two"; }',
    'src/client.ts': "import { getChat } from './two';\nexport function loadChat() { return getChat(); }",
  }, ({ analysis }) => {
    const { target } = assertResolvedCaller(analysis, 'src/client.ts', 'src/two.ts', 'getChat', 'loadChat');
    assert.equal(analysis.graph.edges.some((edge) =>
      edge.type === 'CALLS' && edge.sourcePath === 'src/client.ts' && edge.target.startsWith('fn:src/one.ts:')
    ), false);
    assert.equal(target.relativePath, 'src/two.ts');
  });
});

test('Call resolution: preserves multiple source-backed callers', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function getChat() { return {}; }',
    'src/one.ts': "import { getChat } from './api';\nexport function callerOne() { return getChat(); }",
    'src/two.ts': "import { getChat } from './api';\nexport function callerTwo() { return getChat(); }",
  }, ({ analysis, session }) => {
    const first = assertResolvedCaller(analysis, 'src/one.ts', 'src/api.ts', 'getChat', 'callerOne');
    const second = assertResolvedCaller(analysis, 'src/two.ts', 'src/api.ts', 'getChat', 'callerTwo');
    const impact = analyzeChangeImpact(session, { type: 'symbol', value: 'getChat' });
    assert.deepEqual(
      impact.directDependents.filter((item) => item.type === 'function').map((item) => item.label).sort(),
      ['callerOne', 'callerTwo']
    );
    assert.notEqual(first.caller.id, second.caller.id);
  });
});

test('Call resolution: binds nested calls to their immediate named caller scope', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function getChat() { return {}; }',
    'src/client.ts': "import { getChat } from './api';\nexport function outer() {\n  function inner() { return getChat(); }\n  return inner();\n}",
  }, ({ analysis, session }) => {
    const { caller } = assertResolvedCaller(analysis, 'src/client.ts', 'src/api.ts', 'getChat', 'inner');
    const impact = analyzeChangeImpact(session, { type: 'symbol', value: 'getChat' });
    assert.ok(impact.directDependents.some((item) => item.id === caller.id));
    assert.equal(impact.directDependents.some((item) => item.label === 'outer'), false);
    assert.ok(impact.indirectDependents.some((item) => item.label === 'outer'));
  });
});

test('Call resolution: leaves dynamic property dispatch unresolved', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function getModels() { return []; }',
    'src/client.ts': "import * as api from './api';\nexport function load(methodName) { return api[methodName](); }",
  }, ({ analysis }) => {
    assert.equal(analysis.graph.edges.some((edge) => edge.type === 'CALLS' && edge.sourcePath === 'src/client.ts'), false);
    assert.ok(analysis.unresolvedCallSites.some((site) =>
      site.sourcePath === 'src/client.ts' && site.status === 'unsupported' && site.reason === 'dynamic_property_dispatch'
    ));
  });
});

test('Call resolution: records dynamic import dispatch as unsupported', async () => {
  await withAnalyzedFixture({
    'src/client.ts': "export async function load() { const module = await import('./api'); return module.getChat(); }",
    'src/api.ts': 'export function getChat() { return {}; }',
  }, ({ analysis }) => {
    assert.equal(analysis.graph.edges.some((edge) => edge.type === 'CALLS' && edge.sourcePath === 'src/client.ts'), false);
    assert.ok(analysis.unresolvedCallSites.some((site) =>
      site.sourcePath === 'src/client.ts' && site.status === 'unsupported' && site.reason === 'dynamic_import_dispatch'
    ));
  });
});

test('Call resolution: reports graph incompleteness with source-located unresolved call evidence', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function other() { return 1; }',
    'src/client.ts': "import { missing } from './api';\nexport function load() { return missing(); }",
  }, ({ analysis }) => {
    assert.equal(analysis.completeness.fileParsing.complete, true);
    assert.equal(analysis.completeness.dependencyGraph.complete, false);
    assert.ok(analysis.completeness.dependencyGraph.reasons.includes('unresolved_call_sites'));
    const site = analysis.unresolvedCallSites.find((item) => item.sourcePath === 'src/client.ts');
    assert.equal(site.line, 2);
    assert.equal(site.caller, 'load');
    assert.equal(site.callee, 'missing');
  });
});

test('Call resolution: reports exhausted traversal separately from incomplete graph construction', async () => {
  await withAnalyzedFixture({
    'src/api.ts': 'export function getChat() { return {}; }\nexport function other() { return 1; }',
    'src/client.ts': "import { getChat, missing } from './api';\nexport function load() { getChat(); return missing(); }",
  }, ({ analysis, session }) => {
    const impact = analyzeChangeImpact(session, { type: 'symbol', value: 'getChat' });
    assert.equal(analysis.completeness.repositoryDiscovery.complete, true);
    assert.equal(impact.traversal.complete, true);
    assert.equal(impact.analysisCompleteness.dependencyGraph.complete, false);
    assert.equal(impact.analysisCompleteness.traversal.complete, true);
    assert.equal(impact.analysisCompleteness.complete, false);
    assert.ok(impact.analysisCompleteness.dependencyGraph.reasons.includes('unresolved_call_sites'));
    assert.ok(impact.unresolvedRelationships.some((item) => item.reason === 'missing_export'));
  });
});
