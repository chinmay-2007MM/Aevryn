import { env } from '../config/env.js';
import { getConfiguredAuthService } from '../services/authService.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function parseCookies(cookieHeader) {
  const cookies = Object.create(null);
  if (typeof cookieHeader !== 'string' || !cookieHeader.trim()) {
    return cookies;
  }
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function getSessionCookieName(config = env.auth) {
  return config?.cookieName || 'repomind_session';
}

export function buildSessionCookieOptions(maxAgeMs, options = {}) {
  const isProduction = (options.nodeEnv ?? env.nodeEnv) === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeMs,
  };
}

export function buildClearSessionCookieOptions(options = {}) {
  const isProduction = (options.nodeEnv ?? env.nodeEnv) === 'production';
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  };
}

function normalizeOrigin(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

/**
 * CSRF / Origin protection for state-changing requests.
 * Rejects requests with a mismatched Origin or Referer header.
 * Allows exact configured frontend origin (and in non-production, same-host requests).
 */
export function createOriginGuard(options = {}) {
  const allowedOrigin = normalizeOrigin(options.frontendOrigin ?? env.frontendOrigin);
  const isProduction = (options.nodeEnv ?? env.nodeEnv) === 'production';

  return function originGuard(req, res, next) {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const originHeader = req.get('origin');
    const refererHeader = req.get('referer');

    // No Origin or Referer: reject in production when a session cookie is sent,
    // allow direct non-browser API/test clients otherwise.
    if (!originHeader && !refererHeader) {
      const cookies = parseCookies(req.headers.cookie);
      const hasSessionCookie = Boolean(cookies[getSessionCookieName()]);
      if (isProduction && hasSessionCookie) {
        res.status(403).json({
          success: false,
          error: 'Missing Origin header for state-changing request.',
          code: 'CSRF_ORIGIN_REQUIRED',
        });
        return;
      }
      next();
      return;
    }

    const requestOrigin = originHeader
      ? normalizeOrigin(originHeader)
      : normalizeOrigin(refererHeader);

    if (!requestOrigin) {
      res.status(403).json({
        success: false,
        error: 'Invalid Origin header.',
        code: 'CSRF_ORIGIN_INVALID',
      });
      return;
    }

    if (allowedOrigin && requestOrigin === allowedOrigin) {
      next();
      return;
    }

    // Also allow exact same-origin requests when frontend is served behind same host
    const host = req.get('host');
    const expectedSameOrigin = host ? normalizeOrigin(`${req.protocol}://${host}`) : null;
    if (expectedSameOrigin && requestOrigin === expectedSameOrigin) {
      next();
      return;
    }

    res.status(403).json({
      success: false,
      error: 'Cross-origin state-changing request rejected.',
      code: 'CSRF_ORIGIN_MISMATCH',
    });
  };
}

/**
 * Resolves the authenticated session from the HttpOnly cookie.
 * When enforceAuth is false (dev-only DATABASE_URL-unset compatibility), requests proceed without req.auth.
 * When enforceAuth is true (always true in production or when PostgreSQL is configured),
 * missing/expired/revoked sessions fail closed with 401.
 */
export function createAuthMiddleware(options = {}) {
  const resolveService = () => options.authService || getConfiguredAuthService();
  const isEnforced = () => {
    if (typeof options.enforceAuth === 'boolean') return options.enforceAuth;
    return env.nodeEnv === 'production' || Boolean(resolveService());
  };

  return async function requireAuth(req, res, next) {
    const authService = resolveService();
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[getSessionCookieName()];

    if (!authService) {
      if (env.nodeEnv === 'production' || isEnforced()) {
        res.status(503).json({
          success: false,
          error: 'Authentication service is unavailable.',
          code: 'AUTH_UNAVAILABLE',
        });
        return;
      }
      next();
      return;
    }

    if (!rawToken) {
      res.status(401).json({
        success: false,
        error: 'Authentication required.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    try {
      const resolved = await authService.resolveSession(rawToken);
      if (!resolved) {
        res.status(401).json({
          success: false,
          error: 'Session expired or invalid. Please sign in again.',
          code: 'SESSION_INVALID',
        });
        return;
      }
      req.auth = {
        userId: resolved.userId,
        sessionId: resolved.sessionId,
        user: resolved.user,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Enforces explicit administrator privileges for sensitive shared-state operations
 * (such as approving, invalidating approvals, or executing Flagsmith releases).
 * Rejects unauthenticated callers with 401 and non-admin users with 403.
 */
export function createAdminMiddleware(options = {}) {
  const resolveService = () => options.authService || getConfiguredAuthService();
  const isEnforced = () => {
    if (typeof options.enforceAuth === 'boolean') return options.enforceAuth;
    return env.nodeEnv === 'production' || Boolean(resolveService());
  };

  return function requireAdmin(req, res, next) {
    if (!req.auth) {
      if (!isEnforced()) {
        next();
        return;
      }
      if (!resolveService()) {
        res.status(503).json({
          success: false,
          error: 'Authentication service is unavailable.',
          code: 'AUTH_UNAVAILABLE',
        });
        return;
      }
      res.status(401).json({
        success: false,
        error: 'Authentication required.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    if (req.auth.user?.role !== 'admin') {
      res.status(403).json({
        success: false,
        error: 'Administrator privileges are required for this operation.',
        code: 'ADMIN_REQUIRED',
      });
      return;
    }

    next();
  };
}
