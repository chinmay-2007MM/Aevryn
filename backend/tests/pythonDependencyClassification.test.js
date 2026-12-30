import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  discoverPythonSourceRoots,
  parsePythonSourceContent,
  resolvePythonImportTarget,
} from '../src/services/pythonParserService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';

async function createTempRepo(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-python-deps-'));
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content, 'utf8');
  }
  return root;
}

async function analyzeFixture(files) {
  const root = await createTempRepo(files);
  try {
    const discovery = await discoverRepositoryFiles(root);
    const session = {
      id: 'python-dependency-fixture',
      name: 'python-dependency-fixture',
      source: 'fixture',
      tempDir: root,
      discovery,
      traces: new Map(),
      impactAnalyses: new Map(),
    };
    return await analyzeRepositorySession(session);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('Python parser preserves import specifier, relative level, members, aliases, and importing file', () => {
  const parsed = parsePythonSourceContent(
    'src/consumer.py',
    'from ..services import helper as run_helper, other\nimport requests as http_client\n'
  );
  assert.equal(parsed.imports[0].moduleSpecifier, '..services');
  assert.equal(parsed.imports[0].importLevel, 2);
  assert.equal(parsed.imports[0].importingFile, 'src/consumer.py');
  assert.deepEqual(parsed.imports[0].namedImportBindings, [
    { importedName: 'helper', localName: 'run_helper' },
    { importedName: 'other', localName: 'other' },
  ]);
  assert.equal(parsed.imports[1].moduleSpecifier, 'requests');
  assert.equal(parsed.imports[1].namedImportBindings.length, 0);
});

test('known standard-library roots are classified with version-aware evidence', () => {
  const files = new Set(['src/main.py', 'pyproject.toml']);
  const roots = discoverPythonSourceRoots(files);
  for (const moduleName of ['os', 'json', 'pathlib', 'collections']) {
    const result = resolvePythonImportTarget('src/main.py', moduleName, files, roots, {
      pythonVersionRequirement: '>=3.9',
    });
    assert.equal(result.resolutionStatus, 'external', moduleName);
    assert.equal(result.dependencyClassification, 'standard_library', moduleName);
    assert.equal(result.resolutionEvidence, 'python_standard_library_catalog', moduleName);
  }
  const unknownVersion = resolvePythonImportTarget('src/main.py', 'pathlib', files, roots);
  assert.equal(unknownVersion.resolutionStatus, 'unresolved');
  const poetryVersion = resolvePythonImportTarget('src/main.py', 'pathlib', files, roots, {
    pythonVersionRequirement: '^3.10',
  });
  assert.equal(poetryVersion.dependencyClassification, 'standard_library');
});

test('third-party imports require a matching manifest or lockfile declaration', () => {
  const files = new Set(['src/main.py']);
  const roots = [''];
  for (const packageName of ['requests', 'numpy']) {
    const absent = resolvePythonImportTarget('src/main.py', packageName, files, roots);
    assert.equal(absent.resolutionStatus, 'unresolved', packageName);
    assert.equal(absent.dependencyClassification, 'unresolved', packageName);

    const declared = resolvePythonImportTarget('src/main.py', packageName, files, roots, {
      declaredDependencies: [{ name: packageName, manifestPath: 'requirements.txt', source: 'requirements' }],
    });
    assert.equal(declared.resolutionStatus, 'external', packageName);
    assert.equal(declared.dependencyClassification, 'third_party_declared', packageName);
    assert.equal(declared.availability, 'runtime_installation_not_verified', packageName);
  }
});

test('missing absolute imports remain unresolved instead of becoming external packages', () => {
  const result = resolvePythonImportTarget(
    'src/main.py',
    'missing_local',
    new Set(['src/main.py']),
    ['src/']
  );
  assert.equal(result.resolutionStatus, 'unresolved');
  assert.equal(result.dependencyClassification, 'unresolved');
  assert.equal(result.resolutionEvidence, 'no_local_or_dependency_manifest_evidence');
});

test('ordinary local module imports resolve within the importing project root', () => {
  const files = new Set(['service/pyproject.toml', 'service/src/main.py', 'service/src/helpers.py']);
  const roots = discoverPythonSourceRoots(files);
  const result = resolvePythonImportTarget('service/src/main.py', 'helpers', files, roots);
  assert.equal(result.resolutionStatus, 'resolved');
  assert.equal(result.targetPath, 'service/src/helpers.py');
  assert.equal(result.dependencyClassification, 'local_repository');
});

test('test-scoped local modules resolve for test sources and stay unresolved for production sources', () => {
  const files = new Set([
    'src/application.py',
    'tests/test_consumer.py',
    'tests/test_scope.py',
  ]);
  const roots = discoverPythonSourceRoots(files);
  const testImport = resolvePythonImportTarget('tests/test_consumer.py', 'test_scope', files, roots);
  assert.equal(testImport.resolutionStatus, 'resolved');
  assert.equal(testImport.targetPath, 'tests/test_scope.py');
  assert.equal(testImport.resolutionEvidence, 'python_test_local_module');

  const productionImport = resolvePythonImportTarget('src/application.py', 'test_scope', files, roots);
  assert.equal(productionImport.resolutionStatus, 'unresolved');
  assert.equal(productionImport.candidatePath, 'tests/test_scope.py');
  const qualifiedProductionImport = resolvePythonImportTarget('src/application.py', 'tests.test_scope', files, roots);
  assert.equal(qualifiedProductionImport.resolutionStatus, 'unresolved');
});

test('relative .utils import resolves to the local module without escaping the package', () => {
  const files = new Set(['src/pkg/consumer.py', 'src/pkg/utils.py']);
  const result = resolvePythonImportTarget('src/pkg/consumer.py', '.utils', files, ['src/']);
  assert.equal(result.resolutionStatus, 'resolved');
  assert.equal(result.targetPath, 'src/pkg/utils.py');
  assert.equal(result.resolutionEvidence, 'python_relative_import');
});

test('from . import submodule resolves the imported child module with source-backed package evidence', () => {
  const files = new Set(['src/pkg/consumer.py', 'src/pkg/__init__.py', 'src/pkg/util_mod.py']);
  const sourceContents = new Map([['src/pkg/__init__.py', '# intentionally empty package initializer\n']]);
  const result = resolvePythonImportTarget('src/pkg/consumer.py', '.', files, ['src/'], {
    namedImportBindings: [{ importedName: 'util_mod', localName: 'util_mod' }],
    sourceContents,
  });
  assert.equal(result.resolutionStatus, 'resolved');
  assert.deepEqual(result.targetPaths, ['src/pkg/util_mod.py']);
});

test('from ..services import helper resolves the imported submodule across a parent package', () => {
  const files = new Set([
    'src/pkg/consumer.py',
    'src/services/__init__.py',
    'src/services/helper.py',
  ]);
  const result = resolvePythonImportTarget('src/pkg/consumer.py', '..services', files, ['src/'], {
    namedImportBindings: [{ importedName: 'helper', localName: 'run_helper' }],
    sourceContents: new Map([['src/services/__init__.py', '']]),
  });
  assert.equal(result.resolutionStatus, 'resolved');
  assert.equal(result.targetPath, 'src/services/helper.py');
});

test('competing project roots produce ambiguity instead of first-root selection', () => {
  const files = new Set([
    'packages/a/pyproject.toml', 'packages/a/shared.py',
    'packages/b/pyproject.toml', 'packages/b/shared.py',
    'scripts/consumer.py',
  ]);
  const roots = discoverPythonSourceRoots(files);
  const result = resolvePythonImportTarget('scripts/consumer.py', 'shared', files, roots);
  assert.equal(result.resolutionStatus, 'ambiguous');
  assert.deepEqual(new Set(result.candidates), new Set(['packages/a/shared.py', 'packages/b/shared.py']));
});

test('a project-local import cannot resolve through a sibling project root', () => {
  const files = new Set([
    'packages/a/pyproject.toml', 'packages/a/src/shared.py',
    'packages/b/pyproject.toml', 'packages/b/src/main.py',
  ]);
  const roots = discoverPythonSourceRoots(files);
  const result = resolvePythonImportTarget('packages/b/src/main.py', 'shared', files, roots);
  assert.equal(result.resolutionStatus, 'unresolved');
});

test('unsupported custom import roots remain unresolved without static configuration evidence', () => {
  const files = new Set(['project/main.py', 'project/custom_imports/helper.py']);
  const roots = discoverPythonSourceRoots(files);
  const result = resolvePythonImportTarget('project/main.py', 'helper', files, roots);
  assert.equal(result.resolutionStatus, 'unresolved');
  assert.equal(result.resolutionEvidence, 'no_local_or_dependency_manifest_evidence');
});

test('dynamic sys.path changes do not establish a local import root', async () => {
  const result = await analyzeFixture({
    'project/main.py': 'import sys\nsys.path.insert(0, "custom_imports")\nimport helper\n',
    'project/custom_imports/helper.py': 'def helper():\n    return None\n',
  });
  assert.ok(result.unresolvedDependencies.some((item) => (
    item.specifier === 'helper' && item.resolutionStatus === 'unresolved'
  )));
  assert.equal(result.graph.edges.some((edge) => (
    edge.type === 'IMPORTS' && edge.target === 'file:project/custom_imports/helper.py'
  )), false);
});

test('statically declared setuptools import roots resolve while remaining repository-bounded', async () => {
  const result = await analyzeFixture({
    'pyproject.toml': '[tool.setuptools.packages.find]\nwhere = ["custom_imports"]\n',
    'project/main.py': 'import helper\n',
    'custom_imports/helper.py': 'def helper():\n    return None\n',
  });
  assert.ok(result.graph.edges.some((edge) => (
    edge.type === 'IMPORTS' &&
    edge.source === 'file:project/main.py' &&
    edge.target === 'file:custom_imports/helper.py'
  )));
});

test('graph counts only evidenced Python dependencies and reports unresolved and ambiguous imports', async () => {
  const result = await analyzeFixture({
    'pyproject.toml': '[project]\nname = \"classification-fixture\"\nrequires-python = \">=3.9\"\n',
    'requirements.txt': 'requests>=2.0\n',
    'poetry.lock': '[[package]]\nname = \"numpy\"\nversion = \"2.0.0\"\n',
    'src/main.py': [
      'import os',
      'import json',
      'import pathlib',
      'import collections',
      'import requests',
      'import numpy',
      'import missing_local',
      'import conflicted',
      'from . import helper',
    ].join('\n'),
    'src/helper.py': 'def helper():\n    return None\n',
    'src/conflicted.py': 'value = 1\n',
    'src/conflicted/__init__.py': '',
  });

  const counts = result.summary.pythonDependencyCounts;
  assert.deepEqual(counts, {
    localImports: 1,
    standardLibrary: 4,
    thirdPartyDeclared: 2,
    unresolved: 1,
    ambiguous: 1,
  });
  assert.equal(result.summary.dependencies, 7);
  assert.equal(result.completeness.dependencyGraph.complete, false);
  assert.ok(result.completeness.dependencyGraph.reasons.includes('unresolved_imports'));
  assert.ok(result.completeness.dependencyGraph.reasons.includes('ambiguous_imports'));
  assert.equal(result.completeness.dependencyGraph.unresolvedImports, 1);
  assert.equal(result.completeness.dependencyGraph.ambiguousImports, 1);

  const stdlibEdge = result.graph.edges.find((edge) => edge.target === 'pkg:pathlib');
  assert.equal(stdlibEdge.dependencyClassification, 'standard_library');
  assert.ok(result.graph.nodes.find((node) => node.id === 'pkg:pathlib')?.dependencyClassifications.includes('standard_library'));
  const packageEdge = result.graph.edges.find((edge) => edge.target === 'pkg:requests');
  assert.equal(packageEdge.dependencyClassification, 'third_party_declared');
  assert.equal(packageEdge.availability, 'runtime_installation_not_verified');
  const lockedPackageEdge = result.graph.edges.find((edge) => edge.target === 'pkg:numpy');
  assert.equal(lockedPackageEdge.dependencyClassification, 'third_party_declared');
  assert.equal(lockedPackageEdge.resolutionEvidence, 'python_dependency_manifest');
  assert.equal(result.graph.nodes.some((node) => node.id === 'pkg:missing_local'), false);
  assert.ok(result.unresolvedDependencies.some((item) => item.specifier === 'missing_local'));
  assert.ok(result.unresolvedDependencies.some((item) => item.specifier === 'conflicted' && item.resolutionStatus === 'ambiguous'));
});

test('Python dependency evidence is scoped to its declaring manifest directory', () => {
  const files = new Set(['services/a/main.py', 'services/b/main.py']);
  const result = resolvePythonImportTarget('services/b/main.py', 'requests', files, [''], {
    declaredDependencies: [{ name: 'requests', manifestPath: 'services/a/requirements.txt' }],
  });
  assert.equal(result.resolutionStatus, 'unresolved');
});

test('FastAPI route and handler linking remains intact when unrelated imports are unresolved', async () => {
  const result = await analyzeFixture({
    'api/main.py': [
      'from fastapi import FastAPI',
      'from api.routes import router',
      'import undocumented_vendor',
      'app = FastAPI()',
      'app.include_router(router, prefix=\"/v1\")',
    ].join('\n'),
    'api/routes.py': [
      'from fastapi import APIRouter',
      'router = APIRouter(prefix=\"/items\")',
      '@router.get(\"/\")',
      'def list_items():',
      '    return []',
    ].join('\n'),
  });
  assert.ok(result.restApiLinks.routes.some((route) => route.fullPath === '/v1/items'));
  assert.equal(result.restApiLinks.routes.find((route) => route.fullPath === '/v1/items')?.handlerName, 'list_items');
  assert.ok(result.unresolvedDependencies.some((item) => item.specifier === 'undocumented_vendor'));
});
