import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_CONFIG_UNAVAILABLE_NOTICE,
  getNavbarAuthState,
  resolveAuthConfigState,
  resolveAuthOpenState,
  shouldShowReleaseAuthGate,
  shouldShowWorkspaceAuthGate,
} from '../src/utils/authNav.js';

test('logged-out navbar shows Log in and Sign up and hides account actions', () => {
  assert.deepEqual(getNavbarAuthState(null), {
    showAuthActions: true,
    showAccountActions: false,
  });
});

test('logged-in navbar hides Log in and Sign up and shows account actions', () => {
  assert.deepEqual(getNavbarAuthState({ id: 'u1', email: 'dev@example.com' }), {
    showAuthActions: false,
    showAccountActions: true,
  });
});

test('successful auth config with authEnabled true keeps authentication enabled without a warning', () => {
  const configState = resolveAuthConfigState({
    success: true,
    authEnabled: true,
    inviteRequired: false,
    mode: 'session_cookie',
  });
  const state = resolveAuthOpenState({ authConfigState: configState });

  assert.equal(configState, 'enabled');
  assert.equal(state.sessionNotice, '');
});

test('successful auth config with authEnabled false shows the PostgreSQL configuration warning', () => {
  const configState = resolveAuthConfigState({
    success: true,
    authEnabled: false,
    inviteRequired: false,
    mode: 'dev_no_db',
  });
  const state = resolveAuthOpenState({ authConfigState: configState });

  assert.equal(configState, 'disabled');
  assert.match(state.sessionNotice, /Authentication requires PostgreSQL/i);
});

test('failed or invalid auth config shows backend unavailable instead of PostgreSQL disabled', () => {
  const networkFailureState = resolveAuthConfigState(null);
  const invalidResponseState = resolveAuthConfigState({
    success: true,
    authEnabled: false,
    inviteRequired: false,
    mode: 'session_cookie',
  });
  const state = resolveAuthOpenState({
    authConfigState: networkFailureState,
    notice: 'Sign in to continue.',
  });

  assert.equal(networkFailureState, 'unavailable');
  assert.equal(invalidResponseState, 'unavailable');
  assert.equal(state.sessionNotice, AUTH_CONFIG_UNAVAILABLE_NOTICE);
  assert.doesNotMatch(state.sessionNotice, /PostgreSQL/i);
});

test('resolveAuthOpenState opens login/register mode and routes landing/about to workspace', () => {
  assert.deepEqual(resolveAuthOpenState({ mode: 'login', activePage: 'landing', authEnabled: true }), {
    activePage: 'workspace',
    authInitialMode: 'login',
    sessionNotice: '',
    showAuthModal: true,
  });

  assert.deepEqual(
    resolveAuthOpenState({ mode: 'register', activePage: 'about', authEnabled: true }),
    {
      activePage: 'workspace',
      authInitialMode: 'register',
      sessionNotice: '',
      showAuthModal: true,
    }
  );

  // Keeps release page in place when clicked on Release Center
  assert.deepEqual(
    resolveAuthOpenState({ mode: 'register', activePage: 'release', authEnabled: true }),
    {
      activePage: 'release',
      authInitialMode: 'register',
      sessionNotice: '',
      showAuthModal: true,
    }
  );
});

test('auth gate visibility obeys session state and expired session reset', () => {
  assert.equal(
    shouldShowWorkspaceAuthGate({ authReady: true, authUser: null, showAuthModal: false }),
    false
  );
  assert.equal(
    shouldShowWorkspaceAuthGate({ authReady: true, authUser: null, showAuthModal: true }),
    true
  );
  assert.equal(
    shouldShowWorkspaceAuthGate({
      authReady: true,
      authUser: { email: 'a@b.com' },
      showAuthModal: true,
    }),
    false
  );
  assert.equal(
    shouldShowReleaseAuthGate({ authReady: true, authEnabled: true, authUser: null }),
    true
  );
  assert.equal(
    shouldShowReleaseAuthGate({ authReady: true, authEnabled: true, authUser: { email: 'a@b.com' } }),
    false
  );
});
