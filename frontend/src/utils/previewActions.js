/**
 * Handles "Ingest Another" / Reset for both anonymous preview and authenticated workspaces.
 * For anonymous previews, deletes the server-side repository BEFORE clearing local state.
 * Treats 404 (already expired/deleted) as cleared; preserves workspace on 409 SESSION_ACTIVE or errors.
 */
export async function executeWorkspaceReset({
  isAnonymousPreview,
  repositoryId,
  deleteRepositoryFn,
  resetState,
  inFlightRef,
  setIsDeleting,
  setDeleteError,
}) {
  if (!isAnonymousPreview || !repositoryId) {
    setDeleteError?.('');
    resetState();
    return { cleared: true, deletedServerSide: false, skipped: false };
  }

  if (inFlightRef?.current) {
    return { cleared: false, deletedServerSide: false, skipped: true };
  }

  if (inFlightRef) inFlightRef.current = true;
  setIsDeleting?.(true);
  setDeleteError?.('');

  try {
    await deleteRepositoryFn(repositoryId);
    resetState();
    return { cleared: true, deletedServerSide: true, skipped: false };
  } catch (err) {
    const status = err?.response?.status;
    if (status === 404) {
      resetState();
      return { cleared: true, deletedServerSide: true, alreadyGone: true, skipped: false };
    }
    const code = err?.response?.data?.code;
    const message =
      status === 409 || code === 'SESSION_ACTIVE'
        ? err?.response?.data?.error ||
          'Preview repository has active operations in progress. Wait for them to finish and try again.'
        : err?.response?.data?.error ||
          err?.message ||
          'Unable to delete the preview repository right now. Your workspace has been preserved.';
    setDeleteError?.(message);
    return {
      cleared: false,
      deletedServerSide: false,
      skipped: false,
      error: message,
      status,
      code,
    };
  } finally {
    if (inFlightRef) inFlightRef.current = false;
    setIsDeleting?.(false);
  }
}
