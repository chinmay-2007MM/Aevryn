export function getNavbarAuthState(user) {
  const isAuthenticated = Boolean(user);
  return {
    showAuthActions: !isAuthenticated,
    showAccountActions: isAuthenticated,
  };
}

export function resolveAuthOpenState({ mode = 'login', notice = '', activePage = 'landing', authEnabled = true }) {
  const normalizedMode = mode === 'register' ? 'register' : 'login';
  const nextPage = activePage === 'release' ? 'release' : 'workspace';
  const effectiveNotice =
    notice ||
    (!authEnabled
      ? 'Authentication requires PostgreSQL to be configured on the backend.'
      : '');

  return {
    activePage: nextPage,
    authInitialMode: normalizedMode,
    sessionNotice: effectiveNotice,
    showAuthModal: true,
  };
}

export function shouldShowWorkspaceAuthGate({ authReady, authUser, showAuthModal }) {
  return Boolean(authReady && showAuthModal && !authUser);
}

export function shouldShowReleaseAuthGate({ authReady, authEnabled, authUser }) {
  return Boolean(authReady && authEnabled && !authUser);
}
