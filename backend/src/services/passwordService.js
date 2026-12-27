import crypto from 'node:crypto';
import { promisify } from 'node:util';

const argon2Async = promisify(crypto.argon2);

// OWASP-aligned Argon2id defaults: 64 MiB memory, 3 passes, parallelism 1, 32-byte tag
export const DEFAULT_ARGON2_PARAMS = Object.freeze({
  memory: 65536, // KiB (64 MiB)
  passes: 3,
  parallelism: 1,
  tagLength: 32,
  saltLength: 16,
});

const PHC_PATTERN =
  /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

const MIN_MEMORY_KIB = 8192;
const MAX_MEMORY_KIB = 524288;
const MIN_PASSES = 1;
const MAX_PASSES = 10;
const MIN_PARALLELISM = 1;
const MAX_PARALLELISM = 8;
const MIN_SALT_BYTES = 16;
const MIN_HASH_BYTES = 16;
const MAX_HASH_BYTES = 64;

function toBase64NoPad(buffer) {
  return buffer.toString('base64').replace(/=+$/, '');
}

function fromBase64NoPad(value) {
  if (typeof value !== 'string' || !value || !/^[A-Za-z0-9+/]+$/.test(value)) {
    return null;
  }
  const padLen = (4 - (value.length % 4)) % 4;
  return Buffer.from(`${value}${'='.repeat(padLen)}`, 'base64');
}

export function isArgon2Supported() {
  return typeof crypto.argon2 === 'function';
}

export function assertArgon2Supported() {
  if (!isArgon2Supported()) {
    throw new Error(
      `Node.js ${process.version} does not provide native async crypto.argon2. Node.js 24+ is required for Beta v1 authentication.`
    );
  }
}

export function validatePasswordInput(password) {
  if (typeof password !== 'string') {
    return { valid: false, message: 'Password must be a string.' };
  }
  if (password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, message: 'Password must not exceed 128 characters.' };
  }
  return { valid: true };
}

/**
 * Parses and validates an Argon2id PHC string without throwing on malformed input.
 */
export function parsePhcHash(phcString) {
  if (typeof phcString !== 'string' || phcString.length > 512) {
    return null;
  }
  const match = PHC_PATTERN.exec(phcString);
  if (!match) return null;

  const memory = Number(match[1]);
  const passes = Number(match[2]);
  const parallelism = Number(match[3]);
  const salt = fromBase64NoPad(match[4]);
  const hash = fromBase64NoPad(match[5]);

  if (
    !Number.isSafeInteger(memory) || memory < MIN_MEMORY_KIB || memory > MAX_MEMORY_KIB ||
    !Number.isSafeInteger(passes) || passes < MIN_PASSES || passes > MAX_PASSES ||
    !Number.isSafeInteger(parallelism) || parallelism < MIN_PARALLELISM || parallelism > MAX_PARALLELISM ||
    !salt || salt.length < MIN_SALT_BYTES ||
    !hash || hash.length < MIN_HASH_BYTES || hash.length > MAX_HASH_BYTES
  ) {
    return null;
  }

  return { memory, passes, parallelism, salt, hash };
}

/**
 * Hashes a plaintext password asynchronously using Node.js native Argon2id.
 * Returns a standard PHC-encoded string ($argon2id$v=19$m=...,t=...,p=...$<salt>$<hash>).
 */
export async function hashPassword(password, overrides = {}) {
  assertArgon2Supported();
  const check = validatePasswordInput(password);
  if (!check.valid) {
    const err = new Error(check.message);
    err.code = 'INVALID_PASSWORD';
    err.statusCode = 400;
    throw err;
  }

  const memory = overrides.memory ?? DEFAULT_ARGON2_PARAMS.memory;
  const passes = overrides.passes ?? DEFAULT_ARGON2_PARAMS.passes;
  const parallelism = overrides.parallelism ?? DEFAULT_ARGON2_PARAMS.parallelism;
  const tagLength = overrides.tagLength ?? DEFAULT_ARGON2_PARAMS.tagLength;
  const saltLength = overrides.saltLength ?? DEFAULT_ARGON2_PARAMS.saltLength;

  const salt = crypto.randomBytes(saltLength);
  const derived = await argon2Async('argon2id', {
    message: Buffer.from(password, 'utf8'),
    nonce: salt,
    parallelism,
    tagLength,
    memory,
    passes,
  });

  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${toBase64NoPad(salt)}$${toBase64NoPad(derived)}`;
}

/**
 * Verifies a plaintext password against a stored Argon2id PHC string using constant-time comparison.
 */
export async function verifyPassword(password, storedPhc) {
  assertArgon2Supported();
  if (typeof password !== 'string' || password.length === 0 || password.length > 128) {
    return false;
  }
  const parsed = parsePhcHash(storedPhc);
  if (!parsed) {
    return false;
  }

  try {
    const derived = await argon2Async('argon2id', {
      message: Buffer.from(password, 'utf8'),
      nonce: parsed.salt,
      parallelism: parsed.parallelism,
      tagLength: parsed.hash.length,
      memory: parsed.memory,
      passes: parsed.passes,
    });
    return (
      derived.length === parsed.hash.length &&
      crypto.timingSafeEqual(derived, parsed.hash)
    );
  } catch {
    return false;
  }
}

let cachedDummyHashPromise = null;

/**
 * Returns a memoized valid Argon2id hash used to equalize login timing when an email is unknown.
 */
export function getDummyPasswordHash() {
  if (!cachedDummyHashPromise) {
    cachedDummyHashPromise = hashPassword('repomind-dummy-timing-equalizer-value');
  }
  return cachedDummyHashPromise;
}
