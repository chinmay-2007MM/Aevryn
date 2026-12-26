import crypto from 'node:crypto';
import path from 'node:path';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCES = new Set(['github', 'zip']);
const STATUSES = new Set(['ingesting', 'ready', 'failed', 'deleting']);

let configuredStorage = null;

export class RepositoryMetadataError extends Error {
  constructor(message, code = 'INVALID_REPOSITORY_METADATA') {
    super(message);
    this.name = 'RepositoryMetadataError';
    this.code = code;
  }
}

export function configureRepositoryStorage(storage) {
  configuredStorage = storage || null;
}

export function getConfiguredRepositoryStorage() {
  return configuredStorage;
}

export function createRepositoryStorage(pool) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('Repository storage requires a PostgreSQL query pool.');
  }

  return Object.freeze({
    async create(repository) {
      const valid = validateRepositoryMetadata(repository);
      try {
        const result = await pool.query(
          `INSERT INTO repositories
             (id, owner_user_id, name, source_type, source_metadata, storage_location_id, lifecycle_status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $8)
           RETURNING id, owner_user_id, name, source_type, source_metadata, storage_location_id,
                     lifecycle_status, created_at, updated_at`,
          [
            valid.id,
            valid.ownerUserId,
            valid.name,
            valid.sourceType,
            JSON.stringify(valid.sourceMetadata),
            valid.storageLocationId,
            valid.lifecycleStatus,
            valid.createdAt,
          ]
        );
        return mapRepositoryRow(result.rows[0]);
      } catch (error) {
        if (error?.code === '23505') {
          throw new RepositoryMetadataError('Repository identifier already exists.', 'REPOSITORY_DUPLICATE');
        }
        if (error?.code === '23503') {
          throw new RepositoryMetadataError('Repository owner does not exist.', 'REPOSITORY_OWNER_NOT_FOUND');
        }
        const failure = new Error('Repository metadata could not be persisted.');
        failure.code = 'REPOSITORY_STORAGE_UNAVAILABLE';
        throw failure;
      }
    },

    async updateLifecycle(id, lifecycleStatus, updatedAt = new Date()) {
      assertUuid(id, 'Repository ID');
      if (!STATUSES.has(lifecycleStatus)) {
        throw new RepositoryMetadataError('Invalid repository lifecycle status.');
      }
      try {
        const result = await pool.query(
          `UPDATE repositories SET lifecycle_status = $2, updated_at = $3
           WHERE id = $1
           RETURNING id, owner_user_id, name, source_type, source_metadata, storage_location_id,
                     lifecycle_status, created_at, updated_at`,
          [id, lifecycleStatus, updatedAt]
        );
        if (!result.rows[0]) {
          throw new RepositoryMetadataError('Repository does not exist.', 'REPOSITORY_NOT_FOUND');
        }
        return mapRepositoryRow(result.rows[0]);
      } catch (error) {
        if (error instanceof RepositoryMetadataError) throw error;
        const failure = new Error('Repository metadata could not be updated.');
        failure.code = 'REPOSITORY_STORAGE_UNAVAILABLE';
        throw failure;
      }
    },

    async getById(id) {
      assertUuid(id, 'Repository ID');
      const result = await pool.query(
        `SELECT id, owner_user_id, name, source_type, source_metadata, storage_location_id,
                lifecycle_status, created_at, updated_at
         FROM repositories WHERE id = $1`,
        [id]
      );
      return result.rows[0] ? mapRepositoryRow(result.rows[0]) : null;
    },

    async deleteById(id) {
      assertUuid(id, 'Repository ID');
      await pool.query('DELETE FROM repositories WHERE id = $1', [id]);
    },

    async deleteByStorageLocationId(storageLocationId) {
      assertUuid(storageLocationId, 'Storage location ID');
      await pool.query('DELETE FROM repositories WHERE storage_location_id = $1', [storageLocationId]);
    },
  });
}

export function validateRepositoryMetadata(repository) {
  if (!repository || typeof repository !== 'object' || Array.isArray(repository)) {
    throw new RepositoryMetadataError('Repository metadata must be an object.');
  }
  const id = assertUuid(repository.id, 'Repository ID');
  const storageLocationId = assertUuid(repository.storageLocationId, 'Storage location ID');
  if (repository.ownerUserId !== null && repository.ownerUserId !== undefined) {
    assertUuid(repository.ownerUserId, 'Repository owner ID');
  }
  if (typeof repository.name !== 'string' || !repository.name.trim() || repository.name.trim().length > 255) {
    throw new RepositoryMetadataError('Repository name must contain 1 to 255 characters.');
  }
  if (!SOURCES.has(repository.sourceType)) {
    throw new RepositoryMetadataError('Repository source type is invalid.');
  }
  if (!STATUSES.has(repository.lifecycleStatus)) {
    throw new RepositoryMetadataError('Repository lifecycle status is invalid.');
  }

  const sourceMetadata = repository.sourceMetadata ?? {};
  if (!sourceMetadata || typeof sourceMetadata !== 'object' || Array.isArray(sourceMetadata)) {
    throw new RepositoryMetadataError('Repository source metadata must be a JSON object.');
  }
  let serializedMetadata;
  try {
    serializedMetadata = JSON.stringify(sourceMetadata);
  } catch {
    throw new RepositoryMetadataError('Repository source metadata must be JSON serializable.');
  }
  if (serializedMetadata === undefined || Buffer.byteLength(serializedMetadata, 'utf8') > 64 * 1024) {
    throw new RepositoryMetadataError('Repository source metadata exceeds the supported limit.');
  }

  const createdAt = repository.createdAt ? new Date(repository.createdAt) : new Date();
  if (Number.isNaN(createdAt.getTime())) {
    throw new RepositoryMetadataError('Repository creation timestamp is invalid.');
  }
  return {
    id,
    ownerUserId: repository.ownerUserId || null,
    name: repository.name.trim(),
    sourceType: repository.sourceType,
    sourceMetadata: JSON.parse(serializedMetadata),
    storageLocationId,
    lifecycleStatus: repository.lifecycleStatus,
    createdAt,
  };
}

export function createStorageLocationId() {
  return crypto.randomUUID();
}

export function resolveRepositoryStoragePath(storageLocationId, storageRoot) {
  const id = assertUuid(storageLocationId, 'Storage location ID');
  if (typeof storageRoot !== 'string' || !storageRoot.trim()) {
    throw new RepositoryMetadataError('Repository storage root is not configured.', 'INVALID_STORAGE_ROOT');
  }
  const resolvedRoot = path.resolve(storageRoot);
  const target = path.resolve(resolvedRoot, id);
  const rootWithSeparator = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (!target.startsWith(rootWithSeparator)) {
    throw new RepositoryMetadataError('Repository storage location is outside the configured root.', 'STORAGE_PATH_OUTSIDE_ROOT');
  }
  return target;
}

function assertUuid(value, label) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new RepositoryMetadataError(`${label} must be a valid UUID.`);
  }
  return value;
}

function mapRepositoryRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    name: row.name,
    sourceType: row.source_type,
    sourceMetadata: row.source_metadata,
    storageLocationId: row.storage_location_id,
    lifecycleStatus: row.lifecycle_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
