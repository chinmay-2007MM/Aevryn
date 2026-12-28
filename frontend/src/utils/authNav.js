export function getNavbarAuthState(user) {
  const isAuthenticated = Boolean(user);
  return {
    showAuthActions: !isAuthenticated,
    showAccountActions: isAuthenticated,
  };
}

export const AUTH_CONFIG_UNAVAILABLE_NOTICE =
  'Unable to reach the backend authentication service. Check that the backend is running and try again.';

export function resolveAuthConfigState(config) {
  if (
    !config ||
    config.success !== true ||
    typeof config.authEnabled !== 'boolean' ||
    typeof config.inviteRequired !== 'boolean'
  ) {
    return 'unavailable';
  }

  const expectedMode = config.authEnabled ? 'session_cookie' : 'dev_no_db';
  if (config.mode !== expectedMode) return 'unavailable';

  return config.authEnabled ? 'enabled' : 'disabled';
}

export function resolveAuthOpenState({
  mode = 'login',
  notice = '',
  activePage = 'landing',
  authEnabled = true,
  authConfigState,
}) {
  const normalizedMode = mode === 'register' ? 'register' : 'login';
  const nextPage = activePage === 'release' ? 'release' : 'workspace';
  const configState = authConfigState ?? (authEnabled ? 'enabled' : 'disabled');
  const effectiveNotice =
    configState === 'unavailable'
      ? AUTH_CONFIG_UNAVAILABLE_NOTICE
      : notice ||
        (configState === 'disabled'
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
