import test from 'node:test';
import assert from 'node:assert/strict';
import { executeWorkspaceReset } from '../src/utils/previewActions.js';

test('anonymous reset calls DELETE before clearing workspace state', async () => {
  const events = [];
  const inFlightRef = { current: false };
  let isDeleting = false;
  let deleteError = 'stale error';

  const result = await executeWorkspaceReset({
    isAnonymousPreview: true,
    repositoryId: 'repo-anon-1',
    deleteRepositoryFn: async (id) => {
      events.push(`delete:${id}`);
      assert.equal(isDeleting, true);
    },
    resetState: () => {
      events.push('reset');
    },
    inFlightRef,
    setIsDeleting: (v) => {
      isDeleting = v;
    },
    setDeleteError: (msg) => {
      deleteError = msg;
    },
  });

  assert.deepEqual(events, ['delete:repo-anon-1', 'reset']);
  assert.equal(result.cleared, true);
  assert.equal(result.deletedServerSide, true);
  assert.equal(isDeleting, false);
  assert.equal(deleteError, '');
  assert.equal(inFlightRef.current, false);
});

test('anonymous reset treats 404 (already expired) gracefully and clears workspace', async () => {
  let resetCalls = 0;
  let deleteError = '';
  const inFlightRef = { current: false };

  const result = await executeWorkspaceReset({
    isAnonymousPreview: true,
    repositoryId: 'repo-expired',
    deleteRepositoryFn: async () => {
      const err = new Error('Not found');
      err.response = { status: 404, data: { code: 'SESSION_NOT_FOUND' } };
      throw err;
    },
    resetState: () => {
      resetCalls += 1;
    },
    inFlightRef,
    setIsDeleting: () => {},
    setDeleteError: (msg) => {
      deleteError = msg;
    },
  });

  assert.equal(result.cleared, true);
  assert.equal(result.alreadyGone, true);
  assert.equal(resetCalls, 1);
  assert.equal(deleteError, '');
});

test('anonymous reset preserves workspace state and shows message on 409 SESSION_ACTIVE', async () => {
  let resetCalls = 0;
  let deleteError = '';
  const inFlightRef = { current: false };

  const result = await executeWorkspaceReset({
    isAnonymousPreview: true,
    repositoryId: 'repo-busy',
    deleteRepositoryFn: async () => {
      const err = new Error('Conflict');
      err.response = {
        status: 409,
        data: {
          code: 'SESSION_ACTIVE',
          error: 'Repository has active operations in progress. Try again shortly.',
        },
      };
      throw err;
    },
    resetState: () => {
      resetCalls += 1;
    },
    inFlightRef,
    setIsDeleting: () => {},
    setDeleteError: (msg) => {
      deleteError = msg;
    },
  });

  assert.equal(result.cleared, false);
  assert.equal(resetCalls, 0);
  assert.match(deleteError, /active operations/i);
  assert.equal(inFlightRef.current, false);
});

test('anonymous reset prevents duplicate concurrent DELETE requests', async () => {
  let deleteCalls = 0;
  let resetCalls = 0;
  let resolveDelete;
  const inFlightRef = { current: false };

  const deletePromise = () =>
    new Promise((resolve) => {
      deleteCalls += 1;
      resolveDelete = resolve;
    });

  const first = executeWorkspaceReset({
    isAnonymousPreview: true,
    repositoryId: 'repo-double',
    deleteRepositoryFn: deletePromise,
    resetState: () => {
      resetCalls += 1;
    },
    inFlightRef,
    setIsDeleting: () => {},
    setDeleteError: () => {},
  });

  const second = await executeWorkspaceReset({
    isAnonymousPreview: true,
    repositoryId: 'repo-double',
    deleteRepositoryFn: deletePromise,
    resetState: () => {
      resetCalls += 1;
    },
    inFlightRef,
    setIsDeleting: () => {},
    setDeleteError: () => {},
  });

  assert.equal(second.skipped, true);
  assert.equal(deleteCalls, 1);

  resolveDelete();
  const firstResult = await first;
  assert.equal(firstResult.cleared, true);
  assert.equal(resetCalls, 1);
});

test('authenticated reset clears local state without calling DELETE', async () => {
  let deleteCalls = 0;
  let resetCalls = 0;
  const inFlightRef = { current: false };

  const result = await executeWorkspaceReset({
    isAnonymousPreview: false,
    repositoryId: 'repo-auth-1',
    deleteRepositoryFn: async () => {
      deleteCalls += 1;
    },
    resetState: () => {
      resetCalls += 1;
    },
    inFlightRef,
    setIsDeleting: () => {},
    setDeleteError: () => {},
  });

  assert.equal(deleteCalls, 0);
  assert.equal(resetCalls, 1);
  assert.equal(result.cleared, true);
  assert.equal(result.deletedServerSide, false);
});
