import { Router } from 'express';
import { handleSubmitFeedback } from '../controllers/feedbackController.js';

export function createFeedbackRouter(options = {}) {
  const router = Router();
  const limiters = options.limiters || {};
  const generalLimiter = limiters.general || ((_req, _res, next) => next());
  const originGuard = options.originGuard || ((_req, _res, next) => next());

  router.post('/', originGuard, generalLimiter, handleSubmitFeedback);

  return router;
}

export default createFeedbackRouter();
