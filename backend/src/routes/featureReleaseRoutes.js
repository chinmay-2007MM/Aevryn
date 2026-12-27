import { Router } from 'express';
import {
  handleApproveReleaseProposal,
  handleCreateReleaseProposal,
  handleExecuteReleaseProposal,
  handleGetApprovalStatus,
  handleGetReleaseAudit,
  handleGetReleaseExecutionById,
  handleGetReleaseProposalById,
  handleInvalidateApproval,
  handleListReleaseExecutions,
  handleListReleaseProposals,
} from '../controllers/featureReleaseController.js';

export function createFeatureReleaseRouter(options = {}) {
  const router = Router();
  const limiters = options.limiters || {};
  const generalLimiter = limiters.general || ((_req, _res, next) => next());
  const releaseLimiter = limiters.releaseMutations || ((_req, _res, next) => next());
  const requireAuth = options.requireAuth || ((_req, _res, next) => next());
  const requireAdmin = options.requireAdmin || ((_req, _res, next) => next());

  // Proposal creation & read-only inspection stay strictly authenticated + repository-owner scoped
  // (no Flagsmith write occurs during proposal creation or reads).
  router.post('/:repositoryId/release-proposals', requireAuth, releaseLimiter, handleCreateReleaseProposal);
  router.get('/:repositoryId/release-proposals', requireAuth, generalLimiter, handleListReleaseProposals);
  router.get('/:repositoryId/release-proposals/:proposalId', requireAuth, generalLimiter, handleGetReleaseProposalById);
  // Shared-state approval, invalidation, and execution require authentication + explicit administrator role.
  router.post(
    '/:repositoryId/release-proposals/:proposalId/approve',
    requireAuth,
    requireAdmin,
    releaseLimiter,
    handleApproveReleaseProposal
  );
  router.get(
    '/:repositoryId/release-proposals/:proposalId/approval-status',
    requireAuth,
    generalLimiter,
    handleGetApprovalStatus
  );
  router.post(
    '/:repositoryId/release-proposals/:proposalId/invalidate-approval',
    requireAuth,
    requireAdmin,
    releaseLimiter,
    handleInvalidateApproval
  );
  router.post(
    '/:repositoryId/release-proposals/:proposalId/execute',
    requireAuth,
    requireAdmin,
    releaseLimiter,
    handleExecuteReleaseProposal
  );
  router.get('/:repositoryId/release-executions', requireAuth, generalLimiter, handleListReleaseExecutions);
  router.get('/:repositoryId/release-executions/:executionId', requireAuth, generalLimiter, handleGetReleaseExecutionById);
  router.get('/:repositoryId/release-audit', requireAuth, generalLimiter, handleGetReleaseAudit);

  return router;
}

export default createFeatureReleaseRouter();
