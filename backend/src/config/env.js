import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { parseDatabaseConfig } from '../db/databaseConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(backendRoot, '.env') });

const MB = 1024 * 1024;
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export function parsePositiveIntEnv(name, rawValue, defaultValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return defaultValue;
  }
  const trimmed = String(rawValue).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid environment variable ${name}: expected a positive integer.`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid environment variable ${name}: expected a positive integer.`);
  }
  return parsed;
}

export function parsePortEnv(name, rawValue, defaultValue) {
  const port = parsePositiveIntEnv(name, rawValue, defaultValue);
  if (port > 65535) {
    throw new Error(`Invalid environment variable ${name}: port must be between 1 and 65535.`);
  }
  return port;
}

export function parseHostEnv(rawValue, defaultValue = '0.0.0.0') {
  const host = rawValue === undefined || rawValue === null ? '' : String(rawValue).trim();
  return host || defaultValue;
}

/**
 * Strictly parses TRUST_PROXY. Never accepts boolean "true" (arbitrary proxy chains).
 * Allowed: empty/false, "loopback", or an integer hop count from 1 to 3.
 */
export function parseTrustProxyEnv(rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return false;
  }
  const value = String(rawValue).trim().toLowerCase();
  if (value === 'false' || value === '0') {
    return false;
  }
  if (value === 'loopback') {
    return 'loopback';
  }
  if (/^[1-3]$/.test(value)) {
    return Number(value);
  }
  throw new Error(
    'Invalid environment variable TRUST_PROXY: expected false, loopback, or an integer hop count between 1 and 3 (boolean true is forbidden).'
  );
}

const organisationApiKey =
  process.env.FLAGSMITH_ORGANISATION_API_KEY ||
  process.env.FLAGSMITH_MANAGEMENT_API_TOKEN ||
  '';

export const env = {
  port: parsePortEnv('PORT', process.env.PORT, 5000),
  host: parseHostEnv(process.env.HOST),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
  trustProxy: parseTrustProxyEnv(process.env.TRUST_PROXY),
  shutdownTimeoutMs: parsePositiveIntEnv(
    'SHUTDOWN_TIMEOUT_MS',
    process.env.SHUTDOWN_TIMEOUT_MS,
    10000
  ),
  ingestion: {
    tempDir: process.env.REPO_TEMP_DIR
      ? path.resolve(process.env.REPO_TEMP_DIR)
      : path.resolve(backendRoot, 'tmp', 'sessions'),
    maxZipSizeBytes: parsePositiveIntEnv(
      'MAX_ZIP_SIZE_BYTES',
      process.env.MAX_ZIP_SIZE_BYTES,
      50 * MB
    ),
    maxZipEntries: parsePositiveIntEnv('MAX_ZIP_ENTRIES', process.env.MAX_ZIP_ENTRIES, 5000),
    maxZipUncompressedBytes: parsePositiveIntEnv(
      'MAX_ZIP_UNCOMPRESSED_BYTES',
      process.env.MAX_ZIP_UNCOMPRESSED_BYTES,
      100 * MB
    ),
    maxDiscoveredFiles: parsePositiveIntEnv(
      'MAX_DISCOVERED_FILES',
      process.env.MAX_DISCOVERED_FILES,
      5000
    ),
    maxFileSizeBytes: parsePositiveIntEnv(
      'MAX_FILE_SIZE_BYTES',
      process.env.MAX_FILE_SIZE_BYTES,
      1 * MB
    ),
    gitCloneTimeoutMs: parsePositiveIntEnv(
      'GIT_CLONE_TIMEOUT_MS',
      process.env.GIT_CLONE_TIMEOUT_MS,
      30000
    ),
    sessionTtlMs: parsePositiveIntEnv(
      'SESSION_TTL_MS',
      process.env.SESSION_TTL_MS,
      60 * 60 * 1000
    ),
    sessionCleanupIntervalMs: parsePositiveIntEnv(
      'SESSION_CLEANUP_INTERVAL_MS',
      process.env.SESSION_CLEANUP_INTERVAL_MS,
      5 * 60 * 1000
    ),
  },
  llm: {
    provider: process.env.LLM_PROVIDER || 'openai',
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || '',
    isConfigured: Boolean(process.env.LLM_API_KEY),
  },
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    isConfigured: Boolean(process.env.GEMINI_API_KEY),
  },
  flagsmith: {
    enabled: process.env.FLAGSMITH_ENABLED
      ? process.env.FLAGSMITH_ENABLED === 'true'
      : Boolean(organisationApiKey),
    apiUrl: (process.env.FLAGSMITH_API_URL || 'https://api.flagsmith.com').replace(/\/+$/, ''),
    organisationApiKey,
    projectId: process.env.FLAGSMITH_PROJECT_ID || '',
    allowedProjectId: parsePositiveIntEnv(
      'FLAGSMITH_PROJECT_ID',
      process.env.FLAGSMITH_PROJECT_ID,
      56459
    ),
    devEnvironmentId: parsePositiveIntEnv(
      'FLAGSMITH_DEV_ENVIRONMENT_ID',
      process.env.FLAGSMITH_DEV_ENVIRONMENT_ID,
      120776
    ),
    productionEnvironmentId: parsePositiveIntEnv(
      'FLAGSMITH_PRODUCTION_ENVIRONMENT_ID',
      process.env.FLAGSMITH_PRODUCTION_ENVIRONMENT_ID,
      120777
    ),
    environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY || '',
    environmentName: process.env.FLAGSMITH_ENVIRONMENT_NAME || '',
    isSdkConfigured: Boolean(process.env.FLAGSMITH_ENVIRONMENT_KEY),
    isManagementConfigured: Boolean(organisationApiKey),
  },
  mongodb: {
    uri: process.env.MONGODB_URI || '',
    isConfigured: Boolean(process.env.MONGODB_URI),
  },
  database: parseDatabaseConfig(process.env),
  rateLimits: {
    general: {
      windowMs: parsePositiveIntEnv(
        'RATE_LIMIT_GENERAL_WINDOW_MS',
        process.env.RATE_LIMIT_GENERAL_WINDOW_MS,
        FIFTEEN_MINUTES_MS
      ),
      max: parsePositiveIntEnv(
        'RATE_LIMIT_GENERAL_MAX',
        process.env.RATE_LIMIT_GENERAL_MAX,
        120
      ),
    },
    ingestion: {
      windowMs: parsePositiveIntEnv(
        'RATE_LIMIT_INGESTION_WINDOW_MS',
        process.env.RATE_LIMIT_INGESTION_WINDOW_MS,
        FIFTEEN_MINUTES_MS
      ),
      max: parsePositiveIntEnv(
        'RATE_LIMIT_INGESTION_MAX',
        process.env.RATE_LIMIT_INGESTION_MAX,
        10
      ),
    },
    aiAndAnalysis: {
      windowMs: parsePositiveIntEnv(
        'RATE_LIMIT_AI_WINDOW_MS',
        process.env.RATE_LIMIT_AI_WINDOW_MS,
        FIFTEEN_MINUTES_MS
      ),
      max: parsePositiveIntEnv(
        'RATE_LIMIT_AI_MAX',
        process.env.RATE_LIMIT_AI_MAX,
        20
      ),
    },
    releaseMutations: {
      windowMs: parsePositiveIntEnv(
        'RATE_LIMIT_RELEASE_WINDOW_MS',
        process.env.RATE_LIMIT_RELEASE_WINDOW_MS,
        FIFTEEN_MINUTES_MS
      ),
      max: parsePositiveIntEnv(
        'RATE_LIMIT_RELEASE_MAX',
        process.env.RATE_LIMIT_RELEASE_MAX,
        30
      ),
    },
    auth: {
      windowMs: parsePositiveIntEnv(
        'RATE_LIMIT_AUTH_WINDOW_MS',
        process.env.RATE_LIMIT_AUTH_WINDOW_MS,
        FIFTEEN_MINUTES_MS
      ),
      max: parsePositiveIntEnv(
        'RATE_LIMIT_AUTH_MAX',
        process.env.RATE_LIMIT_AUTH_MAX,
        15
      ),
    },
    anonIngestion: {
      windowMs: parsePositiveIntEnv(
        'RATE_LIMIT_ANON_INGESTION_WINDOW_MS',
        process.env.RATE_LIMIT_ANON_INGESTION_WINDOW_MS,
        FIFTEEN_MINUTES_MS
      ),
      max: parsePositiveIntEnv(
        'RATE_LIMIT_ANON_INGESTION_MAX',
        process.env.RATE_LIMIT_ANON_INGESTION_MAX,
        3
      ),
    },
    anonAnalysis: {
      windowMs: parsePositiveIntEnv(
        'RATE_LIMIT_ANON_ANALYSIS_WINDOW_MS',
        process.env.RATE_LIMIT_ANON_ANALYSIS_WINDOW_MS,
        FIFTEEN_MINUTES_MS
      ),
      max: parsePositiveIntEnv(
        'RATE_LIMIT_ANON_ANALYSIS_MAX',
        process.env.RATE_LIMIT_ANON_ANALYSIS_MAX,
        10
      ),
    },
    anonAi: {
      windowMs: parsePositiveIntEnv(
        'RATE_LIMIT_ANON_AI_WINDOW_MS',
        process.env.RATE_LIMIT_ANON_AI_WINDOW_MS,
        FIFTEEN_MINUTES_MS
      ),
      max: parsePositiveIntEnv(
        'RATE_LIMIT_ANON_AI_MAX',
        process.env.RATE_LIMIT_ANON_AI_MAX,
        6
      ),
    },
  },
  preview: {
    cookieName:
      (process.env.ANON_COOKIE_NAME || 'repomind_anon_session').trim() ||
      'repomind_anon_session',
    sessionTtlMs: parsePositiveIntEnv(
      'ANON_SESSION_TTL_MS',
      process.env.ANON_SESSION_TTL_MS,
      20 * 60 * 1000
    ),
    maxChatQuestions: parsePositiveIntEnv(
      'ANON_MAX_CHAT_QUESTIONS',
      process.env.ANON_MAX_CHAT_QUESTIONS,
      5
    ),
    maxActiveRepos: parsePositiveIntEnv(
      'ANON_MAX_ACTIVE_REPOS',
      process.env.ANON_MAX_ACTIVE_REPOS,
      1
    ),
  },
  auth: {
    cookieName: (process.env.AUTH_COOKIE_NAME || 'repomind_session').trim() || 'repomind_session',
    sessionIdleTtlMs: parsePositiveIntEnv(
      'AUTH_SESSION_IDLE_TTL_MS',
      process.env.AUTH_SESSION_IDLE_TTL_MS,
      24 * 60 * 60 * 1000
    ),
    sessionAbsoluteTtlMs: parsePositiveIntEnv(
      'AUTH_SESSION_ABSOLUTE_TTL_MS',
      process.env.AUTH_SESSION_ABSOLUTE_TTL_MS,
      7 * 24 * 60 * 60 * 1000
    ),
    betaInviteCode: (process.env.BETA_INVITE_CODE || '').trim(),
  },
};
