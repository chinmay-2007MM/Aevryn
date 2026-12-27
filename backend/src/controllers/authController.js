import { env } from '../config/env.js';
import { getConfiguredAuthService } from '../services/authService.js';
import {
  buildClearSessionCookieOptions,
  buildSessionCookieOptions,
  getSessionCookieName,
  parseCookies,
} from '../middleware/auth.js';

function resolveService(req) {
  return req.authService || getConfiguredAuthService();
}

export async function handleGetAuthConfig(req, res) {
  const authService = resolveService(req);
  res.status(200).json({
    success: true,
    authEnabled: Boolean(authService),
    inviteRequired: authService ? authService.isInviteRequired() : false,
    mode: authService ? 'session_cookie' : 'dev_no_db',
  });
}

export async function handleRegister(req, res, next) {
  const authService = resolveService(req);
  if (!authService) {
    res.status(503).json({
      success: false,
      error: 'Authentication requires PostgreSQL to be configured.',
      code: 'AUTH_UNAVAILABLE',
    });
    return;
  }

  try {
    const { email, password, inviteCode } = req.body || {};
    const { user, session } = await authService.registerUser({
      email,
      password,
      inviteCode,
      userAgent: req.get('user-agent') || null,
      ip: req.ip || null,
    });

    const maxAgeMs = Math.max(0, new Date(session.expiresAt).getTime() - Date.now());
    res.cookie(getSessionCookieName(), session.token, buildSessionCookieOptions(maxAgeMs));
    res.status(201).json({
      success: true,
      user,
    });
  } catch (err) {
    next(err);
  }
}

export async function handleLogin(req, res, next) {
  const authService = resolveService(req);
  if (!authService) {
    res.status(503).json({
      success: false,
      error: 'Authentication requires PostgreSQL to be configured.',
      code: 'AUTH_UNAVAILABLE',
    });
    return;
  }

  try {
    const { email, password } = req.body || {};
    const { user, session } = await authService.loginUser({
      email,
      password,
      userAgent: req.get('user-agent') || null,
      ip: req.ip || null,
    });

    const maxAgeMs = Math.max(0, new Date(session.expiresAt).getTime() - Date.now());
    res.cookie(getSessionCookieName(), session.token, buildSessionCookieOptions(maxAgeMs));
    res.status(200).json({
      success: true,
      user,
    });
  } catch (err) {
    next(err);
  }
}

export async function handleLogout(req, res, next) {
  const authService = resolveService(req);
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[getSessionCookieName()];

  try {
    if (authService && rawToken) {
      await authService.logoutSession(rawToken);
    }
  } catch (err) {
    next(err);
    return;
  }

  res.clearCookie(getSessionCookieName(), buildClearSessionCookieOptions());
  res.status(200).json({
    success: true,
    message: 'Signed out successfully.',
  });
}

export function handleGetMe(req, res) {
  if (!req.auth?.user) {
    res.status(401).json({
      success: false,
      error: 'Authentication required.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }
  res.status(200).json({
    success: true,
    user: req.auth.user,
  });
}
