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
  const requireAdmin = options.requireAdmin || ((_req, _res, next) => next());

  // Proposal creation & read-only inspection stay authenticated + repository-owner scoped
  // (no Flagsmith write occurs during proposal creation or reads).
  router.post('/:repositoryId/release-proposals', releaseLimiter, handleCreateReleaseProposal);
  router.get('/:repositoryId/release-proposals', generalLimiter, handleListReleaseProposals);
  router.get('/:repositoryId/release-proposals/:proposalId', generalLimiter, handleGetReleaseProposalById);
  // Shared-state approval, invalidation, and execution require explicit administrator role.
  router.post(
    '/:repositoryId/release-proposals/:proposalId/approve',
    requireAdmin,
    releaseLimiter,
    handleApproveReleaseProposal
  );
  router.get(
    '/:repositoryId/release-proposals/:proposalId/approval-status',
    generalLimiter,
    handleGetApprovalStatus
  );
  router.post(
    '/:repositoryId/release-proposals/:proposalId/invalidate-approval',
    requireAdmin,
    releaseLimiter,
    handleInvalidateApproval
  );
  router.post(
    '/:repositoryId/release-proposals/:proposalId/execute',
    requireAdmin,
    releaseLimiter,
    handleExecuteReleaseProposal
  );
  router.get('/:repositoryId/release-executions', generalLimiter, handleListReleaseExecutions);
  router.get('/:repositoryId/release-executions/:executionId', generalLimiter, handleGetReleaseExecutionById);
  router.get('/:repositoryId/release-audit', generalLimiter, handleGetReleaseAudit);

  return router;
}

export default createFeatureReleaseRouter();
