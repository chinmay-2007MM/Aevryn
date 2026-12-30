import { Router } from 'express';
import healthRoutes from './health.routes.js';
import { createAuthRouter } from './authRoutes.js';
import { createRepositoryRouter } from './repositoryRoutes.js';
import flagsmithRoutes from './flagsmithRoutes.js';
import { createFeatureReleaseRouter } from './featureReleaseRoutes.js';
import { createRepositoryChatRouter } from './repositoryChatRoutes.js';
import { createFeedbackRouter } from './feedbackRoutes.js';
import { createApiRateLimiters } from '../middleware/rateLimit.js';
import {
  createAdminMiddleware,
  createAuthMiddleware,
  createOriginGuard,
  createPreviewAccessMiddleware,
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
  const previewOrAuth =
    options.previewOrAuth ||
    createPreviewAccessMiddleware({
      authService: options.authService,
      enforceAuth: options.enforceAuth,
      allowCreateAnon: false,
    });
  const previewCreateOrAuth =
    options.previewCreateOrAuth ||
    createPreviewAccessMiddleware({
      authService: options.authService,
      enforceAuth: options.enforceAuth,
      allowCreateAnon: true,
    });
  const originGuard =
    options.originGuard ||
    createOriginGuard({
      frontendOrigin: options.frontendOrigin,
    });

  // Health endpoint is intentionally public & exempt from rate limiting
  router.use('/health', healthRoutes);

  router.use('/auth', createAuthRouter({ limiters, requireAuth, originGuard }));

  // Mount /repos routers with per-route auth so preview routes (/ingest/github, /analyze*, /graph, /analysis,
  // /files/content, /chat, DELETE /:id) do not get blocked by featureReleaseRoutes' requireAuth middleware.
  router.use(
    '/repos',
    originGuard,
    createRepositoryRouter({
      limiters,
      requireAuth,
      previewOrAuth,
      previewCreateOrAuth,
      maxZipSizeBytes: options.maxZipSizeBytes,
    })
  );
  router.use(
    '/repos',
    originGuard,
    createFeatureReleaseRouter({ limiters, requireAuth, requireAdmin })
  );
  router.use('/repos', originGuard, createRepositoryChatRouter({ limiters, requireAuth, previewOrAuth }));
  router.use('/flagsmith', requireAuth, limiters.general, flagsmithRoutes);
  router.use('/feedback', createFeedbackRouter({ limiters, originGuard }));

  return router;
}

export default createApiRouter();
