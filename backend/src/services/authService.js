import crypto from 'node:crypto';
import { env } from '../config/env.js';
import {
  getDummyPasswordHash,
  hashPassword,
  validatePasswordInput,
  verifyPassword,
} from './passwordService.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENERIC_LOGIN_ERROR = 'Invalid email or password.';

export class AuthError extends Error {
  constructor(message, code = 'AUTH_ERROR', statusCode = 401) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

let configuredAuthService = null;

export function configureAuthService(service) {
  configuredAuthService = service || null;
}

export function getConfiguredAuthService() {
  return configuredAuthService;
}

export function normalizeEmail(rawEmail) {
  if (typeof rawEmail !== 'string') return '';
  return rawEmail.trim().toLowerCase();
}

export function validateEmail(rawEmail) {
  const trimmed = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  const normalized = normalizeEmail(rawEmail);
  if (!normalized || normalized.length < 3 || normalized.length > 320 || !EMAIL_PATTERN.test(normalized)) {
    return { valid: false, message: 'Please provide a valid email address.' };
  }
  return { valid: true, email: trimmed, emailNormalized: normalized };
}

export function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

export function hashIpAddress(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return null;
  return crypto.createHash('sha256').update(rawIp.trim()).digest('hex');
}

export function verifyInviteCode(provided, expected) {
  if (!expected) return true;
  if (typeof provided !== 'string' || !provided.trim()) return false;
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function mapSafeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    emailVerified: Boolean(row.email_verified_at),
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
  };
}

export function createAuthService(pool, config = env.auth) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('Auth service requires a PostgreSQL query pool.');
  }

  const idleTtlMs = config.sessionIdleTtlMs;
  const absoluteTtlMs = config.sessionAbsoluteTtlMs;
  const inviteCode = config.betaInviteCode || '';

  async function createSession(userId, { userAgent = null, ip = null } = {}) {
    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    const sessionId = crypto.randomUUID();
    const nowMs = Date.now();
    const now = new Date(nowMs);
    const expiresAt = new Date(nowMs + absoluteTtlMs);
    const idleExpiresAt = new Date(Math.min(nowMs + idleTtlMs, expiresAt.getTime()));
    const safeUserAgent = typeof userAgent === 'string' ? userAgent.slice(0, 512) : null;
    const ipHash = hashIpAddress(ip);

    await pool.query(
      `INSERT INTO auth_sessions
         (id, user_id, token_hash, created_at, last_seen_at, idle_expires_at, expires_at, user_agent, ip_hash)
       VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $8)`,
      [sessionId, userId, tokenHash, now, idleExpiresAt, expiresAt, safeUserAgent, ipHash]
    );

    return {
      sessionId,
      token: rawToken,
      expiresAt,
      idleExpiresAt,
    };
  }

  return Object.freeze({
    isInviteRequired() {
      return Boolean(inviteCode);
    },

    async registerUser({ email, password, inviteCode: providedInvite, userAgent, ip } = {}) {
      // BETA_INVITE_CODE grants beta participation only; it NEVER verifies email ownership.
      if (inviteCode && !verifyInviteCode(providedInvite, inviteCode)) {
        throw new AuthError('A valid beta invite code is required to register.', 'INVALID_INVITE_CODE', 403);
      }

      const emailCheck = validateEmail(email);
      if (!emailCheck.valid) {
        throw new AuthError(emailCheck.message, 'INVALID_EMAIL', 400);
      }

      const pwCheck = validatePasswordInput(password);
      if (!pwCheck.valid) {
        throw new AuthError(pwCheck.message, 'INVALID_PASSWORD', 400);
      }

      const passwordHash = await hashPassword(password);
      const userId = crypto.randomUUID();

      let userRow;
      try {
        // email_verified_at stays NULL honestly until real email verification exists.
        const result = await pool.query(
          `INSERT INTO users (id, email, email_normalized, password_hash, email_verified_at, role, status)
           VALUES ($1, $2, $3, $4, NULL, 'user', 'active')
           RETURNING id, email, email_verified_at, role, status, created_at`,
          [userId, emailCheck.email, emailCheck.emailNormalized, passwordHash]
        );
        userRow = result.rows[0];
      } catch (error) {
        if (error?.code === '23505') {
          throw new AuthError('An account with this email already exists.', 'EMAIL_ALREADY_EXISTS', 409);
        }
        throw new AuthError('Unable to complete registration.', 'AUTH_STORAGE_UNAVAILABLE', 503);
      }

      const session = await createSession(userRow.id, { userAgent, ip });
      return { user: mapSafeUser(userRow), session };
    },

    async loginUser({ email, password, userAgent, ip } = {}) {
      const normalized = normalizeEmail(email);
      if (!normalized || typeof password !== 'string' || !password) {
        throw new AuthError(GENERIC_LOGIN_ERROR, 'INVALID_CREDENTIALS', 401);
      }

      let result;
      try {
        result = await pool.query(
          `SELECT id, email, email_verified_at, password_hash, role, status, created_at
           FROM users
           WHERE email_normalized = $1`,
          [normalized]
        );
      } catch {
        throw new AuthError('Authentication service temporarily unavailable.', 'AUTH_STORAGE_UNAVAILABLE', 503);
      }

      const userRow = result.rows[0] || null;
      if (!userRow || !userRow.password_hash) {
        // Equalize timing against Argon2id verification on unknown users
        const dummyHash = await getDummyPasswordHash();
        await verifyPassword(password, dummyHash);
        throw new AuthError(GENERIC_LOGIN_ERROR, 'INVALID_CREDENTIALS', 401);
      }

      const valid = await verifyPassword(password, userRow.password_hash);
      if (!valid || userRow.status !== 'active') {
        throw new AuthError(GENERIC_LOGIN_ERROR, 'INVALID_CREDENTIALS', 401);
      }

      const session = await createSession(userRow.id, { userAgent, ip });
      return { user: mapSafeUser(userRow), session };
    },

    async resolveSession(rawToken) {
      if (typeof rawToken !== 'string' || rawToken.length < 32 || rawToken.length > 256) {
        return null;
      }
      const tokenHash = hashSessionToken(rawToken);
      let result;
      try {
        result = await pool.query(
          `SELECT s.id AS session_id, s.user_id, s.idle_expires_at, s.expires_at, s.revoked_at,
                  u.email, u.email_verified_at, u.role, u.status, u.created_at
           FROM auth_sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = $1`,
          [tokenHash]
        );
      } catch {
        throw new AuthError('Authentication service temporarily unavailable.', 'AUTH_STORAGE_UNAVAILABLE', 503);
      }

      const row = result.rows[0];
      if (!row || row.revoked_at || row.status !== 'active') {
        return null;
      }

      const nowMs = Date.now();
      const idleMs = new Date(row.idle_expires_at).getTime();
      const expMs = new Date(row.expires_at).getTime();
      if (nowMs >= expMs || nowMs >= idleMs) {
        return null;
      }

      const nextIdle = new Date(Math.min(nowMs + idleTtlMs, expMs));
      const now = new Date(nowMs);
      try {
        await pool.query(
          `UPDATE auth_sessions SET last_seen_at = $2, idle_expires_at = $3 WHERE id = $1`,
          [row.session_id, now, nextIdle]
        );
      } catch {
        // Non-fatal: keep returning the valid authenticated session
      }

      return {
        sessionId: row.session_id,
        userId: row.user_id,
        expiresAt: row.expires_at,
        idleExpiresAt: nextIdle,
        user: mapSafeUser({
          id: row.user_id,
          email: row.email,
          email_verified_at: row.email_verified_at,
          role: row.role,
          status: row.status,
          created_at: row.created_at,
        }),
      };
    },

    async logoutSession(rawToken) {
      if (typeof rawToken !== 'string' || !rawToken) return;
      const tokenHash = hashSessionToken(rawToken);
      await pool.query(
        `UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, NOW()) WHERE token_hash = $1`,
        [tokenHash]
      );
    },

    async revokeAllUserSessions(userId) {
      await pool.query(
        `UPDATE auth_sessions SET revoked_at = COALESCE(revoked_at, NOW()) WHERE user_id = $1`,
        [userId]
      );
    },
  });
}
