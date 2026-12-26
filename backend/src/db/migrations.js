import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationDirectory = fileURLToPath(new URL('../../migrations/', import.meta.url));
const MIGRATION_LOCK_ID = '728104931';

export async function loadMigrations(directory = migrationDirectory) {
  const names = (await fs.readdir(directory))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/i.test(name))
    .sort();

  return Promise.all(
    names.map(async (name) => {
      const sql = await fs.readFile(path.join(directory, name), 'utf8');
      return {
        version: name,
        sql,
        checksum: crypto.createHash('sha256').update(sql).digest('hex'),
      };
    })
  );
}

export async function runMigrations(pool, options = {}) {
  const migrations = await loadMigrations(options.directory);
  const client = await pool.connect();
  let transactionOpen = false;

  try {
    await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const existingResult = await client.query(
      'SELECT version, checksum FROM schema_migrations ORDER BY version'
    );
    const existing = new Map(existingResult.rows.map((row) => [row.version, row.checksum]));
    let applied = 0;

    for (const migration of migrations) {
      if (existing.has(migration.version)) {
        if (existing.get(migration.version) !== migration.checksum) {
          throw new Error(`Applied migration checksum mismatch: ${migration.version}`);
        }
        continue;
      }

      await client.query('BEGIN');
      transactionOpen = true;
      await client.query(migration.sql);
      await client.query(
        'INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)',
        [migration.version, migration.checksum]
      );
      await client.query('COMMIT');
      transactionOpen = false;
      applied += 1;
    }

    return { status: 'current', applied, total: migrations.length };
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve the original migration failure without exposing driver details.
      }
    }
    const failure = new Error('Database migration failed.');
    failure.code = error?.message?.startsWith('Applied migration checksum mismatch:')
      ? 'MIGRATION_CHECKSUM_MISMATCH'
      : 'MIGRATION_FAILED';
    throw failure;
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_LOCK_ID]);
    } catch {
      // Closing the client releases a session-level advisory lock.
    }
    client.release();
  }
}

export async function getMigrationStatus(pool, options = {}) {
  const migrations = await loadMigrations(options.directory);
  const tableResult = await pool.query(
    "SELECT to_regclass('public.schema_migrations') AS table_name"
  );
  if (!tableResult.rows[0]?.table_name) {
    return { status: 'pending', applied: 0, total: migrations.length };
  }

  const result = await pool.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
  const applied = new Map(result.rows.map((row) => [row.version, row.checksum]));
  for (const migration of migrations) {
    if (applied.has(migration.version) && applied.get(migration.version) !== migration.checksum) {
      return { status: 'checksum_mismatch', applied: applied.size, total: migrations.length };
    }
  }
  return {
    status: applied.size === migrations.length ? 'current' : 'pending',
    applied: applied.size,
    total: migrations.length,
  };
}
