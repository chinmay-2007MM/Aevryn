import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildModuleResolutionContext,
  resolveImportTarget,
} from '../src/services/dependencyResolverService.js';

async function withRepositoryFixture(files, run) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-tsconfig-fixture-'));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(rootDir, ...relativePath.split('/'));
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content, 'utf8');
    }

    const discoveredFileSet = new Set(Object.keys(files));
    const context = await buildModuleResolutionContext({ rootDir, discoveredFileSet });
    await run({ discoveredFileSet, context });
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
}

const json = (value) => JSON.stringify(value, null, 2);

test('Project references: resolves an app alias from a solution-style referenced config', async () => {
  await withRepositoryFixture({
    'apps/client/tsconfig.json': json({
      files: [],
      references: [{ path: './tsconfig.app.json' }],
    }),
    'apps/client/tsconfig.app.json': json({
      compilerOptions: {
        baseUrl: '.',
        paths: { '@/*': ['src/*'] },
      },
      include: ['src/**/*', 'codegen/**/*'],
    }),
    'apps/client/src/api.ts': 'export const api = {};',
    'apps/client/src/components/Sidebar.tsx': "import { api } from '@/api';",
  }, ({ discoveredFileSet, context }) => {
    const result = resolveImportTarget(
      'apps/client/src/components/Sidebar.tsx',
      '@/api',
      discoveredFileSet,
      context
    );
    assert.equal(result.resolutionStatus, 'resolved');
    assert.equal(result.targetPath, 'apps/client/src/api.ts');
    assert.equal(result.resolutionEvidence, 'tsconfig_path_alias');
  });
});

test('Project references: preserves conventional root tsconfig path aliases', async () => {
  await withRepositoryFixture({
    'tsconfig.json': json({
      compilerOptions: {
        baseUrl: '.',
        paths: { '@root/*': ['src/*'] },
      },
      include: ['src/**/*'],
    }),
    'src/lib/value.ts': 'export const value = 1;',
    'src/main.ts': "import { value } from '@root/lib/value';",
  }, ({ discoveredFileSet, context }) => {
    const result = resolveImportTarget('src/main.ts', '@root/lib/value', discoveredFileSet, context);
    assert.equal(result.resolutionStatus, 'resolved');
    assert.equal(result.targetPath, 'src/lib/value.ts');
    assert.equal(result.resolutionEvidence, 'tsconfig_path_alias');
  });
});

test('Project references: isolates multiple monorepo projects and reports overlapping projects as ambiguous', async () => {
  await withRepositoryFixture({
    'tsconfig.json': json({
      files: [],
      references: [
        { path: './apps/web' },
        { path: './apps/api' },
        { path: './apps/tooling' },
      ],
    }),
    'apps/web/tsconfig.json': json({
      files: [],
      references: [{ path: './tsconfig.app.json' }, { path: './tsconfig.node.json' }],
    }),
    'apps/web/tsconfig.base.json': json({
      include: ['src/**/*'],
    }),
    'apps/web/tsconfig.app.json': json({
      extends: './tsconfig.base.json',
      compilerOptions: { paths: { '@web/*': ['src/*'] } },
    }),
    'apps/web/tsconfig.node.json': json({
      compilerOptions: { paths: { '@build/*': ['scripts/*'] } },
      include: ['scripts/**/*'],
    }),
    'apps/web/src/main.ts': "import { page } from '@web/shared/page';",
    'apps/web/src/shared/page.ts': 'export const page = 1;',
    'apps/web/scripts/build.ts': "import { config } from '@build/config';",
    'apps/web/scripts/config.ts': 'export const config = {};',
    'apps/api/tsconfig.json': json({
      files: [],
      references: [{ path: './tsconfig.server.json' }],
    }),
    'apps/api/tsconfig.server.json': json({
      compilerOptions: { paths: { '@api/*': ['src/*'] } },
      include: ['src/**/*'],
    }),
    'apps/api/src/main.ts': "import { handler } from '@api/handler';",
    'apps/api/src/handler.ts': 'export const handler = () => {};',
    'apps/tooling/tsconfig.json': json({
      files: [],
      references: [{ path: './tsconfig.one.json' }, { path: './tsconfig.two.json' }],
    }),
    'apps/tooling/tsconfig.one.json': json({
      compilerOptions: { paths: { '@tool/*': ['one/*'] } },
      include: ['src/**/*'],
    }),
    'apps/tooling/tsconfig.two.json': json({
      compilerOptions: { paths: { '@tool/*': ['two/*'] } },
      include: ['src/**/*'],
    }),
    'apps/tooling/src/index.ts': "import { tool } from '@tool/item';",
    'apps/tooling/one/item.ts': 'export const tool = 1;',
    'apps/tooling/two/item.ts': 'export const tool = 2;',
  }, ({ discoveredFileSet, context }) => {
    const webResult = resolveImportTarget('apps/web/src/main.ts', '@web/shared/page', discoveredFileSet, context);
    assert.equal(webResult.resolutionStatus, 'resolved');
    assert.equal(webResult.targetPath, 'apps/web/src/shared/page.ts');

    const buildResult = resolveImportTarget('apps/web/scripts/build.ts', '@build/config', discoveredFileSet, context);
    assert.equal(buildResult.resolutionStatus, 'resolved');
    assert.equal(buildResult.targetPath, 'apps/web/scripts/config.ts');

    const apiResult = resolveImportTarget('apps/api/src/main.ts', '@api/handler', discoveredFileSet, context);
    assert.equal(apiResult.resolutionStatus, 'resolved');
    assert.equal(apiResult.targetPath, 'apps/api/src/handler.ts');

    const webAliasLeak = resolveImportTarget('apps/web/scripts/build.ts', '@web/shared/page', discoveredFileSet, context);
    assert.notEqual(webAliasLeak.resolutionStatus, 'resolved');
    const apiAliasLeak = resolveImportTarget('apps/api/src/main.ts', '@web/shared/page', discoveredFileSet, context);
    assert.notEqual(apiAliasLeak.resolutionStatus, 'resolved');

    const overlappingProjects = resolveImportTarget(
      'apps/tooling/src/index.ts',
      '@tool/item',
      discoveredFileSet,
      context
    );
    assert.equal(overlappingProjects.resolutionStatus, 'ambiguous');
    assert.equal(overlappingProjects.targetPath, null);
  });
});

test('Project references: leaves a declared alias unresolved when no target is discovered', async () => {
  await withRepositoryFixture({
    'tsconfig.json': json({
      compilerOptions: { paths: { '@local/*': ['src/*'] } },
      include: ['src/**/*'],
    }),
    'src/main.ts': "import { missing } from '@local/missing';",
  }, ({ discoveredFileSet, context }) => {
    const result = resolveImportTarget('src/main.ts', '@local/missing', discoveredFileSet, context);
    assert.equal(result.resolutionStatus, 'unresolved');
    assert.equal(result.resolutionEvidence, 'tsconfig_path_alias');
    assert.equal(result.targetPath, null);
  });
});

test('Project references: preserves genuine external-package classification', async () => {
  await withRepositoryFixture({
    'tsconfig.json': json({
      compilerOptions: {
        paths: { '@local/*': ['src/*'] },
      },
    }),
    'src/main.ts': "import ReactFlow from '@xyflow/react';",
  }, ({ discoveredFileSet, context }) => {
    const result = resolveImportTarget('src/main.ts', '@xyflow/react', discoveredFileSet, context);
    assert.equal(result.resolutionStatus, 'external');
    assert.equal(result.packageName, '@xyflow/react');
  });
});

test('Project references: rejects reference paths that escape the repository', async () => {
  await withRepositoryFixture({
    'tsconfig.json': json({
      files: [],
      references: [{ path: '../../outside-project' }],
    }),
    'src/main.ts': "import { value } from '@outside/value';",
  }, ({ context }) => {
    assert.ok(context.warnings.some((warning) => warning.includes('Invalid project reference')));
  });
});
