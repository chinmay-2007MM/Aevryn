import { Router } from 'express';
import healthRoutes from './health.routes.js';
import { createAuthRouter } from './authRoutes.js';
import { createRepositoryRouter } from './repositoryRoutes.js';
import flagsmithRoutes from './flagsmithRoutes.js';
import { createFeatureReleaseRouter } from './featureReleaseRoutes.js';
import { createRepositoryChatRouter } from './repositoryChatRoutes.js';
import { createApiRateLimiters } from '../middleware/rateLimit.js';
import {
  createAdminMiddleware,
  createAuthMiddleware,
  createOriginGuard,
} from '../middleware/auth.js';

export function createApiRouter(options = {}) {
  const router = Router();
  const limiters = options.rateLimiters || createApiRateLimiters();
  const requireAuth =
    options.requireAuth ||
    createAuthMiddleware({
      authService: options.authService,
      enforceAuth: options.enforceAuth,
    });
  const requireAdmin =
    options.requireAdmin ||
    createAdminMiddleware({
      authService: options.authService,
      enforceAuth: options.enforceAuth,
    });
  const originGuard =
    options.originGuard ||
    createOriginGuard({
      frontendOrigin: options.frontendOrigin,
    });

  // Health endpoint is intentionally public & exempt from rate limiting
  router.use('/health', healthRoutes);

  router.use('/auth', createAuthRouter({ limiters, requireAuth, originGuard }));

  // All repository, nested resource, and Flagsmith endpoints enforce Origin guard + auth
  router.use('/repos', originGuard, requireAuth, createRepositoryRouter({ limiters }));
  router.use('/repos', originGuard, requireAuth, createFeatureReleaseRouter({ limiters, requireAdmin }));
  router.use('/repos', originGuard, requireAuth, createRepositoryChatRouter({ limiters }));
  router.use('/flagsmith', requireAuth, limiters.general, flagsmithRoutes);

  return router;
}

export default createApiRouter();
