import pg from 'pg';
import { env } from '../config/env.js';
import { createAuthService, configureAuthService } from '../services/authService.js';
import { createRepositoryStorage, configureRepositoryStorage } from '../services/repositoryStorage.js';
import { getMigrationStatus, runMigrations } from './migrations.js';

const { Pool } = pg;

let publishedStatus = Object.freeze({
  configured: env.database.configured,
  connected: false,
  migrationStatus: env.database.configured ? 'not_started' : 'not_configured',
  appliedMigrations: 0,
  totalMigrations: 0,
});

export function getDatabaseStatus() {
  return { ...publishedStatus };
}

export function createDatabaseRuntime(config = env.database, options = {}) {
  let pool = null;
  let initialized = false;
  let status = {
    configured: Boolean(config.configured),
    connected: false,
    migrationStatus: config.configured ? 'not_started' : 'not_configured',
    appliedMigrations: 0,
    totalMigrations: 0,
  };
  const publish = () => {
    publishedStatus = Object.freeze({ ...status });
  };

  async function initialize() {
    if (!config.configured) {
      configureRepositoryStorage(null);
      configureAuthService(null);
      initialized = true;
      publish();
      return getStatus();
    }
    if (initialized) return getStatus();

    const poolFactory = options.poolFactory || ((poolConfig) => new Pool(poolConfig));
    try {
      pool = await poolFactory({
        connectionString: config.connectionString,
        max: config.poolMax,
        connectionTimeoutMillis: config.connectionTimeoutMs,
        idleTimeoutMillis: 30000,
        ssl: config.ssl ? { rejectUnauthorized: true } : undefined,
      });
      pool.on?.('error', () => {
        status = { ...status, connected: false };
        publish();
      });
      await pool.query('SELECT 1');
      status = { ...status, connected: true, migrationStatus: 'running' };
      publish();
      const migrationResult = await (options.runMigrations || runMigrations)(pool, options.migrationOptions);
      status = {
        ...status,
        migrationStatus: migrationResult.status,
        appliedMigrations: migrationResult.total,
        totalMigrations: migrationResult.total,
      };
      configureRepositoryStorage(createRepositoryStorage(pool));
      configureAuthService(createAuthService(pool));
      initialized = true;
      publish();
      return getStatus();
    } catch (error) {
      status = { ...status, connected: false, migrationStatus: 'failed' };
      publish();
      try {
        await pool?.end?.();
      } catch {
        // Do not expose connection or shutdown details.
      }
      pool = null;
      configureRepositoryStorage(null);
      configureAuthService(null);
      const failure = new Error('Database initialization failed; backend startup was stopped.');
      failure.code = error?.code === 'MIGRATION_CHECKSUM_MISMATCH'
        ? 'MIGRATION_CHECKSUM_MISMATCH'
        : 'DATABASE_INITIALIZATION_FAILED';
      throw failure;
    }
  }

  async function close() {
    configureRepositoryStorage(null);
    configureAuthService(null);
    if (pool) {
      const activePool = pool;
      pool = null;
      try {
        await activePool.end();
      } finally {
        status = { ...status, connected: false };
        publish();
      }
    }
  }

  async function refreshMigrationStatus() {
    if (!pool) return getStatus();
    try {
      const result = await (options.getMigrationStatus || getMigrationStatus)(pool, options.migrationOptions);
      status = {
        ...status,
        migrationStatus: result.status,
        appliedMigrations: result.applied,
        totalMigrations: result.total,
      };
    } catch {
      status = { ...status, migrationStatus: 'unavailable' };
    }
    publish();
    return getStatus();
  }

  function getStatus() {
    return { ...status };
  }

  return { initialize, close, refreshMigrationStatus, getStatus };
}
