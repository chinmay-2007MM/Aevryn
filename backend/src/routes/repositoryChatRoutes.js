import { Router } from 'express';
import {
  handleInvestigateBug,
  handleRepositoryChat,
} from '../controllers/repositoryChatController.js';

export function createRepositoryChatRouter(options = {}) {
  const router = Router();
  const limiters = options.limiters || {};
  const aiLimiter = limiters.aiAndAnalysis || ((_req, _res, next) => next());
  const anonAiLimiter = limiters.anonAi || aiLimiter;
  const requireAuth = options.requireAuth || ((_req, _res, next) => next());
  const previewOrAuth = options.previewOrAuth || requireAuth;

  const chooseAiLimiter = (req, res, next) =>
    req.principal?.type === 'anonymous_preview'
      ? anonAiLimiter(req, res, next)
      : aiLimiter(req, res, next);

  // Basic Repository Assistant allows capped anonymous preview; Bug Investigator requires account
  router.post('/:repositoryId/chat', previewOrAuth, chooseAiLimiter, handleRepositoryChat);
  router.post('/:repositoryId/investigate', requireAuth, aiLimiter, handleInvestigateBug);

  return router;
}

export default createRepositoryChatRouter();
