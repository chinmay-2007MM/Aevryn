/**
 * Resolves the honest grounding/evidence presentation state for an Assistant message.
 *
 * States:
 * - 'visible':    Visible code evidence cards or referenced files exist.
 * - 'suppressed': Visible arrays are empty, but backend conversationContext confirms
 *                 internal repository grounding exists (citations intentionally hidden).
 * - 'unverified': Neither visible nor internal supporting repository evidence exists.
 */
export function resolveEvidenceState(msg) {
  const evidence = Array.isArray(msg?.evidence) ? msg.evidence : [];
  const filesReferenced = Array.isArray(msg?.filesReferenced) ? msg.filesReferenced : [];
  const ctx = msg?.conversationContext || null;

  const visibleEvidenceCount = evidence.length;
  const visibleFilesCount = filesReferenced.length;
  const hasVisibleEvidence = visibleEvidenceCount > 0 || visibleFilesCount > 0;

  const internalEvidenceCount = Number.isFinite(ctx?.internalEvidenceCount)
    ? Math.max(0, ctx.internalEvidenceCount)
    : visibleEvidenceCount;
  const internalFilesCount = Number.isFinite(ctx?.internalFilesCount)
    ? Math.max(0, ctx.internalFilesCount)
    : visibleFilesCount;
  const hasInternalEvidence = internalEvidenceCount > 0 || internalFilesCount > 0;
  const isGeneralKnowledge = ctx?.queryMode === 'general_knowledge';

  let mode = 'unverified';
  if (hasVisibleEvidence) {
    mode = 'visible';
  } else if (hasInternalEvidence) {
    mode = 'suppressed';
  }

  const rawConfidence = typeof msg?.confidence === 'string' ? msg.confidence.toLowerCase() : 'low';
  const normalizedConfidence = ['high', 'medium', 'low'].includes(rawConfidence)
    ? rawConfidence
    : 'low';

  // Never show misleading medium/high confidence grounding when no supporting evidence exists
  // (general programming concepts are labeled distinctly as general knowledge).
  const displayConfidence =
    mode === 'unverified' && !isGeneralKnowledge ? 'low' : normalizedConfidence;

  const showUnverifiedWarning = mode === 'unverified' && !isGeneralKnowledge;

  const badgeLabel =
    mode === 'unverified'
      ? isGeneralKnowledge
        ? 'general concept'
        : 'unverified · low confidence'
      : `${displayConfidence} confidence`;

  const badgeTone =
    mode === 'unverified'
      ? isGeneralKnowledge
        ? 'general'
        : 'unverified'
      : displayConfidence;

  return {
    mode,
    isGeneralKnowledge,
    visibleEvidenceCount,
    visibleFilesCount,
    internalEvidenceCount,
    internalFilesCount,
    displayConfidence,
    showUnverifiedWarning,
    badgeLabel,
    badgeTone,
  };
}
