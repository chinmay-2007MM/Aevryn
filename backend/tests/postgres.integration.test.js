import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import AdmZip from 'adm-zip';
import { createDatabaseRuntime } from '../src/db/database.js';
import { getMigrationStatus, runMigrations } from '../src/db/migrations.js';
import {
  configureRepositoryStorage,
  createRepositoryStorage,
  resolveRepositoryStoragePath,
} from '../src/services/repositoryStorage.js';
import { cleanupIngestionSession } from '../src/services/sessionStore.js';
import { ingestGithubRepository } from '../src/services/githubService.js';
import { ingestZipRepository } from '../src/services/zipService.js';

const { Pool } = pg;
const TEST_URL = process.env.DATABASE_TEST_URL || '';

function validateIsolatedLocalTestUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATABASE_TEST_URL must be a PostgreSQL URL for a local isolated test database.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('PostgreSQL integration tests only accept a loopback database host.');
  }
  if (!/^repomind_test[a-z0-9_]*$/i.test(decodeURIComponent(url.pathname.slice(1)))) {
    throw new Error('PostgreSQL integration tests require a database named repomind_test*.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_TEST_URL must use PostgreSQL.');
  }
  return url;
}

test('PostgreSQL integration: schema, migrations, repository persistence, ingestion, and shutdown', {
  skip: TEST_URL ? false : 'Set DATABASE_TEST_URL to a disposable loopback repomind_test* database.',
}, async (t) => {
  const testUrl = validateIsolatedLocalTestUrl(TEST_URL);
  const databaseName = decodeURIComponent(testUrl.pathname.slice(1));
  const schema = `stage31_${crypto.randomUUID().replaceAll('-', '')}`;
  const adminPool = new Pool({ connectionString: TEST_URL, max: 1, connectionTimeoutMillis: 2000 });
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({
    connectionString: TEST_URL,
    max: 5,
    connectionTimeoutMillis: 2000,
    options: `-c search_path=${schema}`,
  });
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-pg-integration-'));
  const runtime = createDatabaseRuntime({
    configured: true,
    connectionString: TEST_URL,
    poolMax: 5,
    connectionTimeoutMs: 2000,
    ssl: false,
  }, {
    poolFactory: async () => pool,
  });

  try {
    await t.test('real connection initializes and migration 0001 creates schema', async () => {
      const status = await runtime.initialize();
      assert.equal(status.connected, true);
      assert.equal(status.migrationStatus, 'current');
      assert.equal(status.totalMigrations, 1);
      const tables = await pool.query(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`
      );
      assert.deepEqual(tables.rows.map((row) => row.table_name), [
        'analysis_runs',
        'auth_sessions',
        'oauth_identities',
        'repositories',
        'schema_migrations',
        'users',
      ]);
      const migration = await pool.query('SELECT version, checksum FROM schema_migrations');
      assert.equal(migration.rows[0].version, '0001_auth_and_repository_foundation.sql');
      assert.match(migration.rows[0].checksum, /^[a-f0-9]{64}$/);
    });

    await t.test('foreign keys, indexes, and migration idempotence are present', async () => {
      const constraints = await pool.query(
        `SELECT child_ns.nspname || '.' || child.relname AS table_name,
                parent_ns.nspname || '.' || parent.relname AS parent_table
         FROM pg_constraint constraint_row
         JOIN pg_class child ON child.oid = constraint_row.conrelid
         JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
         JOIN pg_class parent ON parent.oid = constraint_row.confrelid
         JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
         WHERE constraint_row.contype = 'f' AND child_ns.nspname = current_schema()`
      );
      const foreignKeys = constraints.rows.map((row) => `${row.table_name}->${row.parent_table}`);
      assert.ok(foreignKeys.includes(`${schema}.oauth_identities->${schema}.users`));
      assert.ok(foreignKeys.includes(`${schema}.auth_sessions->${schema}.users`));
      assert.ok(foreignKeys.includes(`${schema}.repositories->${schema}.users`));
      assert.ok(foreignKeys.includes(`${schema}.analysis_runs->${schema}.repositories`));

      const indexes = await pool.query(
        `SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()`
      );
      const indexNames = indexes.rows.map((row) => row.indexname);
      assert.ok(indexNames.includes('repositories_owner_created_idx'));
      assert.ok(indexNames.includes('analysis_runs_repository_created_idx'));

      const rerun = await runMigrations(pool);
      assert.equal(rerun.applied, 0);
      assert.equal((await getMigrationStatus(pool)).status, 'current');
    });

    await t.test('concurrent first migration attempts serialize and apply once', async () => {
      const concurrentSchema = `${schema}_race`;
      await adminPool.query(`CREATE SCHEMA "${concurrentSchema}"`);
      const concurrentPool = new Pool({
        connectionString: TEST_URL,
        max: 3,
        connectionTimeoutMillis: 2000,
        options: `-c search_path=${concurrentSchema}`,
      });
      try {
        const results = await Promise.all([
          runMigrations(concurrentPool),
          runMigrations(concurrentPool),
        ]);
        assert.equal(results.reduce((sum, result) => sum + result.applied, 0), 1);
        const result = await concurrentPool.query('SELECT COUNT(*)::int AS count FROM schema_migrations');
        assert.equal(result.rows[0].count, 1);
      } finally {
        await concurrentPool.end();
        await adminPool.query(`DROP SCHEMA "${concurrentSchema}" CASCADE`);
      }
    });

    await t.test('checksum mismatch is rejected without exposing SQL or connection secrets', async () => {
      const migrationDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-pg-migration-drift-'));
      try {
        await fs.writeFile(
          path.join(migrationDirectory, '0001_auth_and_repository_foundation.sql'),
          'CREATE TABLE users (id UUID);\n'
        );
        await assert.rejects(
          runMigrations(pool, { directory: migrationDirectory }),
          (error) => error.code === 'MIGRATION_CHECKSUM_MISMATCH' && error.message === 'Database migration failed.'
        );
      } finally {
        await fs.rm(migrationDirectory, { recursive: true, force: true });
      }
    });

    await t.test('repository metadata CRUD and lifecycle use owner FKs and UUID storage identifiers', async () => {
      const ownerId = crypto.randomUUID();
      await pool.query(
        'INSERT INTO users (id, email, email_normalized) VALUES ($1, $2, $3)',
        [ownerId, 'owner@example.invalid', 'owner@example.invalid']
      );
      const storage = createRepositoryStorage(pool);
      const repositoryId = crypto.randomUUID();
      const created = await storage.create({
        id: repositoryId,
        ownerUserId: ownerId,
        name: 'integration-repo',
        sourceType: 'github',
        sourceMetadata: { repositoryUrl: 'https://github.com/example/integration-repo' },
        storageLocationId: repositoryId,
        lifecycleStatus: 'ingesting',
      });
      assert.equal(created.ownerUserId, ownerId);
      assert.equal(created.storageLocationId, repositoryId);
      assert.equal((await storage.getById(repositoryId)).name, 'integration-repo');
      assert.equal((await storage.updateLifecycle(repositoryId, 'ready')).lifecycleStatus, 'ready');
      await assert.rejects(
        storage.create({
          id: crypto.randomUUID(),
          ownerUserId: crypto.randomUUID(),
          name: 'missing-owner',
          sourceType: 'zip',
          sourceMetadata: {},
          storageLocationId: crypto.randomUUID(),
          lifecycleStatus: 'ingesting',
        }),
        (error) => error.code === 'REPOSITORY_OWNER_NOT_FOUND'
      );
      await assert.rejects(
        storage.create({
          id: crypto.randomUUID(), ownerUserId: null, name: 'bad-storage', sourceType: 'zip',
          sourceMetadata: {}, storageLocationId: 'C:\\private\\repo', lifecycleStatus: 'ingesting',
        }),
        /UUID/
      );
      assert.equal(resolveRepositoryStoragePath(repositoryId, tempRoot), path.join(tempRoot, repositoryId));
      await storage.deleteById(repositoryId);
      assert.equal(await storage.getById(repositoryId), null);
    });

    await t.test('GitHub and ZIP ingestion persist metadata without changing static analysis inputs', async () => {
      configureRepositoryStorage(createRepositoryStorage(pool));
      const github = await ingestGithubRepository('https://github.com/example/repomind-stage31', {
        tempDirRoot: tempRoot,
        fetchImpl: async () => ({ status: 200, headers: { get: () => null } }),
        cloneImpl: async (_url, target) => {
          await fs.writeFile(path.join(target, 'index.js'), 'export const ready = true;\n');
        },
      });
      const githubMetadata = await pool.query('SELECT * FROM repositories WHERE id = $1', [github.id]);
      assert.equal(githubMetadata.rows[0].lifecycle_status, 'ready');
      assert.equal(githubMetadata.rows[0].owner_user_id, null);

      const archive = new AdmZip();
      archive.addFile('main.py', Buffer.from('value = 1\n'));
      const zip = await ingestZipRepository({
        originalname: 'sample.zip',
        buffer: archive.toBuffer(),
      }, {}, { tempDirRoot: tempRoot });
      const zipMetadata = await pool.query('SELECT * FROM repositories WHERE id = $1', [zip.id]);
      assert.equal(zipMetadata.rows[0].lifecycle_status, 'ready');
      assert.deepEqual(zipMetadata.rows[0].source_metadata, { uploadName: 'sample.zip' });

      const githubCleanup = await cleanupIngestionSession(github.id, { sessionRoot: tempRoot });
      const zipCleanup = await cleanupIngestionSession(zip.id, { sessionRoot: tempRoot });
      assert.equal(githubCleanup.cleaned, true);
      assert.equal(zipCleanup.cleaned, true);
      configureRepositoryStorage(null);
    });

    await t.test('database connection failures are sanitized and pool shutdown is clean', async () => {
      const unavailableRuntime = createDatabaseRuntime({
        configured: true,
        connectionString: `postgresql://private:secret@127.0.0.1:1/${databaseName}`,
        poolMax: 1,
        connectionTimeoutMs: 200,
        ssl: false,
      });
      await assert.rejects(unavailableRuntime.initialize(), (error) => {
        assert.equal(error.code, 'DATABASE_INITIALIZATION_FAILED');
        assert.equal(error.message.includes('secret'), false);
        assert.equal(error.message.includes('127.0.0.1'), false);
        return true;
      });
      await runtime.close();
      assert.equal(runtime.getStatus().connected, false);
      assert.equal(runtime.getStatus().migrationStatus, 'current');
    });
  } finally {
    configureRepositoryStorage(null);
    await runtime.close().catch(() => {});
    await pool.end().catch(() => {});
    await adminPool.query(`DROP SCHEMA "${schema}" CASCADE`).catch(() => {});
    await adminPool.end().catch(() => {});
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
