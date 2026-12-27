import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveEvidenceState } from '../src/utils/assistantEvidence.js';

test('resolveEvidenceState: State A (visible evidence exists)', () => {
  const state = resolveEvidenceState({
    evidence: [{ filePath: 'README.md', lineStart: 1, lineEnd: 6, description: 'Overview' }],
    filesReferenced: ['README.md', 'pyproject.toml'],
    confidence: 'medium',
    conversationContext: {
      queryMode: 'repository_specific',
      internalEvidenceCount: 1,
      internalFilesCount: 2,
      visibleEvidenceCount: 1,
    },
  });

  assert.equal(state.mode, 'visible');
  assert.equal(state.visibleEvidenceCount, 1);
  assert.equal(state.visibleFilesCount, 2);
  assert.equal(state.displayConfidence, 'medium');
  assert.equal(state.showUnverifiedWarning, false);
  assert.equal(state.badgeLabel, 'medium confidence');
});

test('resolveEvidenceState: State B (internal evidence exists, citations suppressed)', () => {
  const state = resolveEvidenceState({
    evidence: [],
    filesReferenced: [],
    confidence: 'medium',
    conversationContext: {
      queryMode: 'follow_up',
      internalEvidenceCount: 2,
      internalFilesCount: 1,
      visibleEvidenceCount: 0,
    },
  });

  assert.equal(state.mode, 'suppressed');
  assert.equal(state.visibleEvidenceCount, 0);
  assert.equal(state.visibleFilesCount, 0);
  assert.equal(state.internalEvidenceCount, 2);
  assert.equal(state.internalFilesCount, 1);
  assert.equal(state.displayConfidence, 'medium');
  assert.equal(state.showUnverifiedWarning, false);
  assert.equal(state.badgeLabel, 'medium confidence');
});

test('resolveEvidenceState: State C (no supporting evidence shows unverified warning, never medium confidence)', () => {
  const state = resolveEvidenceState({
    evidence: [],
    filesReferenced: [],
    confidence: 'medium',
    conversationContext: {
      queryMode: 'repository_specific',
      internalEvidenceCount: 0,
      internalFilesCount: 0,
      visibleEvidenceCount: 0,
    },
  });

  assert.equal(state.mode, 'unverified');
  assert.equal(state.visibleEvidenceCount, 0);
  assert.equal(state.internalEvidenceCount, 0);
  assert.equal(state.displayConfidence, 'low');
  assert.equal(state.showUnverifiedWarning, true);
  assert.equal(state.badgeLabel, 'unverified · low confidence');
  assert.equal(state.badgeTone, 'unverified');
});

test('resolveEvidenceState: general knowledge is distinguished from unverified repo claims', () => {
  const state = resolveEvidenceState({
    evidence: [],
    filesReferenced: [],
    confidence: 'high',
    conversationContext: {
      queryMode: 'general_knowledge',
      internalEvidenceCount: 0,
      internalFilesCount: 0,
      visibleEvidenceCount: 0,
    },
  });

  assert.equal(state.mode, 'unverified');
  assert.equal(state.isGeneralKnowledge, true);
  assert.equal(state.showUnverifiedWarning, false);
  assert.equal(state.badgeLabel, 'general concept');
  assert.equal(state.badgeTone, 'general');
});
