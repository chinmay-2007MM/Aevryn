import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDataFlowTraceState,
  reduceDataFlowTraceState,
} from '../src/utils/dataFlowTraceState.js';

test('a failed trace request clears previously displayed results', () => {
  let state = createDataFlowTraceState('repo-a');
  state = reduceDataFlowTraceState(state, {
    type: 'requestStarted',
    repositoryId: 'repo-a',
    requestId: 1,
  });
  state = reduceDataFlowTraceState(state, {
    type: 'requestSucceeded',
    repositoryId: 'repo-a',
    requestId: 1,
    responseRepositoryId: 'repo-a',
    trace: { repositoryId: 'repo-a', paths: [{ pathId: 'old-path' }] },
  });
  assert.ok(state.trace);

  state = reduceDataFlowTraceState(state, {
    type: 'requestStarted',
    repositoryId: 'repo-a',
    requestId: 2,
  });
  assert.equal(state.trace, null);

  state = reduceDataFlowTraceState(state, {
    type: 'requestFailed',
    repositoryId: 'repo-a',
    requestId: 2,
    error: 'Trace request failed.',
  });
  assert.equal(state.trace, null);
  assert.equal(state.errorMsg, 'Trace request failed.');
  assert.equal(state.isTracing, false);
});

test('repository changes invalidate late responses from the previous repository', () => {
  let state = createDataFlowTraceState('repo-a');
  state = reduceDataFlowTraceState(state, {
    type: 'requestStarted',
    repositoryId: 'repo-a',
    requestId: 1,
  });
  state = reduceDataFlowTraceState(state, {
    type: 'repositoryChanged',
    repositoryId: 'repo-b',
    requestId: 2,
  });
  state = reduceDataFlowTraceState(state, {
    type: 'requestSucceeded',
    repositoryId: 'repo-a',
    requestId: 1,
    responseRepositoryId: 'repo-a',
    trace: { repositoryId: 'repo-a', paths: [{ pathId: 'stale-path' }] },
  });

  assert.equal(state.repositoryId, 'repo-b');
  assert.equal(state.trace, null);
  assert.equal(state.errorMsg, '');
  assert.equal(state.isTracing, false);
});

test('response identity must match both the request and trace repository IDs', () => {
  let state = createDataFlowTraceState('repo-a');
  state = reduceDataFlowTraceState(state, {
    type: 'requestStarted',
    repositoryId: 'repo-a',
    requestId: 1,
  });
  state = reduceDataFlowTraceState(state, {
    type: 'requestSucceeded',
    repositoryId: 'repo-a',
    requestId: 1,
    responseRepositoryId: 'repo-b',
    trace: { repositoryId: 'repo-b', paths: [{ pathId: 'foreign-path' }] },
  });

  assert.equal(state.trace, null);
  assert.match(state.errorMsg, /identity did not match/i);
  assert.equal(state.isTracing, false);
});
