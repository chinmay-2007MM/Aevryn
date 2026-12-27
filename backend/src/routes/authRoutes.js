import { Router } from 'express';
import {
  handleGetAuthConfig,
  handleGetMe,
  handleLogin,
  handleLogout,
  handleRegister,
} from '../controllers/authController.js';

export function createAuthRouter(options = {}) {
  const router = Router();
  const limiters = options.limiters || {};
  const authLimiter = limiters.auth || ((_req, _res, next) => next());
  const generalLimiter = limiters.general || ((_req, _res, next) => next());
  const requireAuth = options.requireAuth || ((_req, _res, next) => next());
  const originGuard = options.originGuard || ((_req, _res, next) => next());

  router.get('/config', generalLimiter, handleGetAuthConfig);
  router.post('/register', originGuard, authLimiter, handleRegister);
  router.post('/login', originGuard, authLimiter, handleLogin);
  router.post('/logout', originGuard, authLimiter, handleLogout);
  router.get('/me', generalLimiter, requireAuth, handleGetMe);

  return router;
}

export default createAuthRouter();
