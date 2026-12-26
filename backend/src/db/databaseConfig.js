export function parseDatabaseConfig(source = process.env) {
  const connectionString = String(source.DATABASE_URL || '').trim();
  const configured = connectionString.length > 0;

  if (configured) {
    let parsed;
    try {
      parsed = new URL(connectionString);
    } catch {
      throw new Error('Invalid DATABASE_URL: expected a PostgreSQL connection URL.');
    }
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname) {
      throw new Error('Invalid DATABASE_URL: expected a PostgreSQL connection URL.');
    }
  }

  const poolMax = parsePositiveInteger(source.DATABASE_POOL_MAX, 5, 'DATABASE_POOL_MAX');
  const connectionTimeoutMs = parsePositiveInteger(
    source.DATABASE_CONNECT_TIMEOUT_MS,
    5000,
    'DATABASE_CONNECT_TIMEOUT_MS'
  );
  const sslValue = String(source.DATABASE_SSL || 'false').trim().toLowerCase();
  if (!['true', 'false'].includes(sslValue)) {
    throw new Error('Invalid DATABASE_SSL: expected true or false.');
  }

  return Object.freeze({
    configured,
    connectionString: configured ? connectionString : null,
    poolMax,
    connectionTimeoutMs,
    ssl: sslValue === 'true',
  });
}

function parsePositiveInteger(raw, fallback, name) {
  const value = String(raw ?? '').trim();
  if (!value) return fallback;
  if (!/^\d+$/.test(value)) {
    throw new Error(`Invalid ${name}: expected a positive integer.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name}: expected a positive integer.`);
  }
  return parsed;
}
