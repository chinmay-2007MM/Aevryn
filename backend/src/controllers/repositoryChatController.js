import { askRepositoryAssistant } from '../services/repositoryChatService.js';
import { investigateRepositoryBug } from '../services/codeInvestigationService.js';
import {
  beginSessionOperation,
  endSessionOperation,
  reservePreviewChatQuota,
} from '../services/sessionStore.js';

function ownerOpts(req) {
  if (req.principal) return { principal: req.principal };
  return req.auth?.userId ? { ownerUserId: req.auth.userId } : {};
}

export async function handleRepositoryChat(req, res, next) {
  const { repositoryId } = req.params;
  const { question } = req.body || {};

  if (typeof question !== 'string' || !question.trim()) {
    res.status(400).json({
      success: false,
      error: 'Please provide a non-empty question.',
      code: 'EMPTY_QUESTION',
    });
    return;
  }

  const session = beginSessionOperation(repositoryId, ownerOpts(req));
  if (!session) {
    res.status(404).json({
      success: false,
      error: 'Repository session not found or expired.',
      code: 'SESSION_NOT_FOUND',
    });
    return;
  }

  let reservation = null;
  try {
    // Atomically reserve preview chat slot BEFORE calling Gemini so concurrent
    // or failing requests cannot bypass the anonymous preview quota.
    reservation = reservePreviewChatQuota(session);
    if (!reservation.allowed) {
      res.status(429).json({
        success: false,
        error: `You have used all ${reservation.quota.limit} anonymous preview questions for this repository. Sign in to continue asking questions.`,
        code: 'PREVIEW_CHAT_LIMIT_REACHED',
        previewQuota: reservation.quota,
      });
      return;
    }

    const data = await askRepositoryAssistant(session, question);

    res.status(200).json({
      success: true,
      repositoryId,
      data,
      ...(reservation.quota ? { previewQuota: reservation.quota } : {}),
    });
  } catch (err) {
    if (reservation?.quota && err && typeof err === 'object') {
      err.previewQuota = reservation.quota;
    }
    next(err);
  } finally {
    endSessionOperation(repositoryId);
  }
}

export async function handleInvestigateBug(req, res, next) {
  const { repositoryId } = req.params;
  const session = beginSessionOperation(repositoryId, ownerOpts(req));
  if (!session) {
    res.status(404).json({
      success: false,
      error: 'Repository session not found or expired.',
      code: 'SESSION_NOT_FOUND',
    });
    return;
  }

  try {
    const investigation = await investigateRepositoryBug(session, req.body || {});
    res.status(200).json({
      success: true,
      repositoryId,
      investigation,
    });
  } catch (err) {
    next(err);
  } finally {
    endSessionOperation(repositoryId);
  }
}
