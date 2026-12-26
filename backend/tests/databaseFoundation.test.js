import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseDatabaseConfig } from '../src/db/databaseConfig.js';
import { createDatabaseRuntime } from '../src/db/database.js';
import { getMigrationStatus, runMigrations } from '../src/db/migrations.js';
import {
  configureRepositoryStorage,
  createRepositoryStorage,
  resolveRepositoryStoragePath,
} from '../src/services/repositoryStorage.js';
import { cleanupIngestionSession, createIngestionSession } from '../src/services/sessionStore.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const REPOSITORY_ID = '22222222-2222-4222-8222-222222222222';
const STORAGE_ID = REPOSITORY_ID;

function createMigrationPool() {
  const state = { migrations: new Map(), migrationSql: [], released: 0 };
  const query = async (sql, values = []) => {
    const normalized = String(sql).trim().toLowerCase();
    if (normalized.startsWith('select pg_advisory_')) return { rows: [{}], rowCount: 1 };
    if (normalized.startsWith('create table if not exists schema_migrations')) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('select version, checksum from schema_migrations')) {
      return {
        rows: [...state.migrations].map(([version, checksum]) => ({ version, checksum })),
        rowCount: state.migrations.size,
      };
    }
    if (normalized === 'begin' || normalized === 'commit' || normalized === 'rollback') {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('insert into schema_migrations')) {
      state.migrations.set(values[0], values[1]);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('create table users')) {
      state.migrationSql.push(String(sql));
      return { rows: [], rowCount: 0 };
    }
    if (normalized.includes('to_regclass')) {
      return { rows: [{ table_name: state.migrations.size ? 'schema_migrations' : null }], rowCount: 1 };
    }
    throw new Error(`Unexpected migration fixture query: ${normalized.slice(0, 80)}`);
  };
  return {
    state,
    query,
    async connect() {
      return {
        query,
        release() {
          state.released += 1;
        },
      };
    },
  };
}

function createRepositoryPoolFixture() {
  const rows = new Map();
  const users = new Set();
  const pool = {
    rows,
    users,
    async query(sql, values = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim().toLowerCase();
      if (normalized.startsWith('insert into repositories')) {
        const [id, ownerUserId, name, sourceType, sourceJson, storageLocationId, lifecycleStatus, createdAt] = values;
        if (ownerUserId && !users.has(ownerUserId)) {
          const error = new Error('foreign key');
          error.code = '23503';
          throw error;
        }
        if (rows.has(id) || [...rows.values()].some((row) => row.storage_location_id === storageLocationId)) {
          const error = new Error('unique');
          error.code = '23505';
          throw error;
        }
        const row = {
          id,
          owner_user_id: ownerUserId,
          name,
          source_type: sourceType,
          source_metadata: JSON.parse(sourceJson),
          storage_location_id: storageLocationId,
          lifecycle_status: lifecycleStatus,
          created_at: createdAt,
          updated_at: createdAt,
        };
        rows.set(id, row);
        return { rows: [row], rowCount: 1 };
      }
      if (normalized.startsWith('update repositories set lifecycle_status')) {
        const [id, lifecycleStatus, updatedAt] = values;
        const row = rows.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        Object.assign(row, { lifecycle_status: lifecycleStatus, updated_at: updatedAt });
        return { rows: [row], rowCount: 1 };
      }
      if (normalized.startsWith('select id, owner_user_id, name, source_type')) {
        const row = rows.get(values[0]);
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (normalized.startsWith('delete from repositories where id =')) {
        return { rowCount: rows.delete(values[0]) ? 1 : 0, rows: [] };
      }
      if (normalized.startsWith('delete from repositories where storage_location_id =')) {
        const entry = [...rows.entries()].find(([, row]) => row.storage_location_id === values[0]);
        if (entry) rows.delete(entry[0]);
        return { rowCount: entry ? 1 : 0, rows: [] };
      }
      throw new Error(`Unexpected repository fixture query: ${normalized.slice(0, 100)}`);
    },
  };
  return pool;
}

test('Database config validates PostgreSQL URLs and safe connection settings', () => {
  assert.deepEqual(parseDatabaseConfig({}), {
    configured: false,
    connectionString: null,
    poolMax: 5,
    connectionTimeoutMs: 5000,
    ssl: false,
  });
  const configured = parseDatabaseConfig({
    DATABASE_URL: 'postgresql://repomind:secret@127.0.0.1/repomind',
    DATABASE_POOL_MAX: '8',
    DATABASE_CONNECT_TIMEOUT_MS: '2500',
    DATABASE_SSL: 'true',
  });
  assert.equal(configured.configured, true);
  assert.equal(configured.poolMax, 8);
  assert.equal(configured.connectionTimeoutMs, 2500);
  assert.equal(configured.ssl, true);
  assert.throws(() => parseDatabaseConfig({ DATABASE_URL: 'mysql://localhost/db' }), /PostgreSQL/);
  assert.throws(() => parseDatabaseConfig({ DATABASE_POOL_MAX: '0' }), /positive integer/);
  assert.throws(() => parseDatabaseConfig({ DATABASE_SSL: 'yes' }), /true or false/);
});

test('Database migrations apply once, report status, and reject changed applied migrations', async () => {
  const pool = createMigrationPool();
  const first = await runMigrations(pool);
  const second = await runMigrations(pool);
  const status = await getMigrationStatus(pool);
  assert.equal(first.status, 'current');
  assert.equal(first.applied, 1);
  assert.equal(second.applied, 0);
  assert.equal(status.status, 'current');
  assert.equal(status.applied, 1);
  assert.equal(pool.state.migrationSql.length, 1);
  assert.equal(pool.state.released, 2);

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-migration-test-'));
  try {
    await fs.writeFile(path.join(directory, '0001_auth_and_repository_foundation.sql'), 'CREATE TABLE users (id UUID);\n');
    await assert.rejects(
      runMigrations(pool, { directory }),
      (error) => error.code === 'MIGRATION_CHECKSUM_MISMATCH' && !error.message.includes('secret')
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Database runtime fails closed with sanitized errors when configured database is unavailable', async () => {
  let closed = false;
  const secretUrl = 'postgresql://user:super-secret@db.internal/repomind';
  const runtime = createDatabaseRuntime(
    { configured: true, connectionString: secretUrl, poolMax: 5, connectionTimeoutMs: 50, ssl: false },
    {
      poolFactory: async () => ({
        async query() {
          throw new Error(`connection failed for ${secretUrl}`);
        },
        async end() {
          closed = true;
        },
      }),
    }
  );
  await assert.rejects(runtime.initialize(), (error) => {
    assert.equal(error.code, 'DATABASE_INITIALIZATION_FAILED');
    assert.equal(error.message.includes('super-secret'), false);
    return true;
  });
  assert.equal(closed, true);
  assert.equal(runtime.getStatus().migrationStatus, 'failed');
});

test('Repository storage validates metadata, enforces duplicate IDs and owner foreign keys', async () => {
  const pool = createRepositoryPoolFixture();
  pool.users.add(USER_ID);
  const storage = createRepositoryStorage(pool);
  const metadata = {
    id: REPOSITORY_ID,
    ownerUserId: USER_ID,
    name: 'private-repo',
    sourceType: 'github',
    sourceMetadata: { repositoryUrl: 'https://github.com/example/private-repo' },
    storageLocationId: STORAGE_ID,
    lifecycleStatus: 'ingesting',
  };
  const created = await storage.create(metadata);
  assert.equal(created.ownerUserId, USER_ID);
  assert.deepEqual(created.sourceMetadata, metadata.sourceMetadata);
  await assert.rejects(storage.create(metadata), (error) => error.code === 'REPOSITORY_DUPLICATE');
  await assert.rejects(
    storage.create({ ...metadata, id: '33333333-3333-4333-8333-333333333333', ownerUserId: '44444444-4444-4444-8444-444444444444' }),
    (error) => error.code === 'REPOSITORY_OWNER_NOT_FOUND'
  );
  await assert.rejects(storage.create({ ...metadata, name: '   ' }), /Repository name/);
  await assert.rejects(storage.create({ ...metadata, sourceType: 'filesystem' }), /source type/);
  await assert.rejects(storage.create({ ...metadata, storageLocationId: '../../outside' }), /UUID/);
  const ready = await storage.updateLifecycle(REPOSITORY_ID, 'ready');
  assert.equal(ready.lifecycleStatus, 'ready');
});

test('Repository storage location IDs resolve only below the configured root', () => {
  const root = path.join(os.tmpdir(), 'repomind-storage-root');
  const resolved = resolveRepositoryStoragePath(STORAGE_ID, root);
  assert.equal(resolved, path.join(path.resolve(root), STORAGE_ID));
  assert.throws(() => resolveRepositoryStoragePath('../../outside', root), /UUID/);
  assert.throws(() => resolveRepositoryStoragePath(STORAGE_ID, ''), /root is not configured/);
});

test('Repository session cleanup removes filesystem data and persisted metadata', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-persisted-session-'));
  const pool = createRepositoryPoolFixture();
  configureRepositoryStorage(createRepositoryStorage(pool));
  try {
    const session = await createIngestionSession({
      name: 'cleanup-repository',
      source: 'zip',
      tempDirRoot: root,
      sourceMetadata: { uploadName: 'source.zip' },
    });
    await fs.writeFile(path.join(session.tempDir, 'source.py'), 'print("not executed")');
    assert.ok(pool.rows.has(session.id));
    assert.equal(session.storageLocationId, session.id);

    const result = await cleanupIngestionSession(session.id, { sessionRoot: root });
    assert.equal(result.cleaned, true);
    assert.equal(pool.rows.has(session.id), false);
    await assert.rejects(fs.access(session.tempDir), { code: 'ENOENT' });
  } finally {
    configureRepositoryStorage(null);
    await fs.rm(root, { recursive: true, force: true });
  }
});
