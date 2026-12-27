import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createApiRateLimiters } from '../src/middleware/rateLimit.js';
import {
  cleanupIngestionSession,
  createIngestionSession,
  saveReleaseProposalToSession,
} from '../src/services/sessionStore.js';

const FRONTEND_ORIGIN = 'http://localhost:5173';

const USERS = {
  'user-token-000000000000000000000000000001': {
    sessionId: 'sess-user',
    userId: '11111111-1111-4111-8111-111111111111',
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'member@example.com',
      emailVerified: false,
      role: 'user',
      status: 'active',
    },
  },
  'admin-token-00000000000000000000000000001': {
    sessionId: 'sess-admin',
    userId: '22222222-2222-4222-8222-222222222222',
    user: {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'admin@example.com',
      emailVerified: false,
      role: 'admin',
      status: 'active',
    },
  },
};

const fakeAuthService = {
  isInviteRequired: () => true,
  async resolveSession(token) {
    return USERS[token] || null;
  },
};

async function startServer(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Flagsmith RBAC: normal users cannot approve, invalidate, or execute shared releases; admins pass authorization gate', async () => {
  const app = createApp({
    authService: fakeAuthService,
    enforceAuth: true,
    frontendOrigin: FRONTEND_ORIGIN,
    rateLimiters: createApiRateLimiters({
      general: { max: 200 },
      releaseMutations: { max: 200 },
      auth: { max: 200 },
    }),
  });
  const { server, baseUrl } = await startServer(app);

  const userSession = await createIngestionSession({
    name: 'member-repo',
    source: 'zip',
    ownerUserId: USERS['user-token-000000000000000000000000000001'].userId,
  });
  const adminSession = await createIngestionSession({
    name: 'admin-repo',
    source: 'zip',
    ownerUserId: USERS['admin-token-00000000000000000000000000001'].userId,
  });

  saveReleaseProposalToSession(userSession.id, {
    proposalId: 'prop-member-1',
    repositoryId: userSession.id,
    featureName: 'demo_flag',
    operation: 'ENABLE_FEATURE',
    status: 'PENDING_APPROVAL',
  });
  saveReleaseProposalToSession(adminSession.id, {
    proposalId: 'prop-admin-1',
    repositoryId: adminSession.id,
    featureName: 'demo_flag',
    operation: 'ENABLE_FEATURE',
    status: 'PENDING_APPROVAL',
  });

  const userCookie = 'repomind_session=user-token-000000000000000000000000000001';
  const adminCookie = 'repomind_session=admin-token-00000000000000000000000000001';

  try {
    // 1. Unauthenticated callers get 401 on read-only AND mutating endpoints
    for (const [method, urlPath] of [
      ['GET', '/api/flagsmith/status'],
      ['GET', `/api/repos/${userSession.id}/release-proposals`],
      ['POST', `/api/repos/${userSession.id}/release-proposals/prop-member-1/approve`],
      ['POST', `/api/repos/${userSession.id}/release-proposals/prop-member-1/invalidate-approval`],
      ['POST', `/api/repos/${userSession.id}/release-proposals/prop-member-1/execute`],
    ]) {
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({ approvalToken: 'x' }) } : {}),
      });
      assert.equal(res.status, 401, `Expected 401 unauthenticated for ${method} ${urlPath}, got ${res.status}`);
    }

    // 2. Normal authenticated user CAN read Flagsmith status and own proposals/audit
    const readStatus = await fetch(`${baseUrl}/api/flagsmith/status`, { headers: { Cookie: userCookie } });
    assert.equal(readStatus.status, 200);
    const readProps = await fetch(`${baseUrl}/api/repos/${userSession.id}/release-proposals`, {
      headers: { Cookie: userCookie },
    });
    assert.equal(readProps.status, 200);
    const readAudit = await fetch(`${baseUrl}/api/repos/${userSession.id}/release-audit`, {
      headers: { Cookie: userCookie },
    });
    assert.equal(readAudit.status, 200);

    // 3. Normal authenticated user CANNOT approve, invalidate, or execute — even on OWN repository
    for (const action of ['approve', 'invalidate-approval', 'execute']) {
      const res = await fetch(
        `${baseUrl}/api/repos/${userSession.id}/release-proposals/prop-member-1/${action}`,
        {
          method: 'POST',
          headers: {
            Cookie: userCookie,
            Origin: FRONTEND_ORIGIN,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ approvalToken: 'dummy-token' }),
        }
      );
      assert.equal(res.status, 403, `Expected 403 for normal user on ${action}, got ${res.status}`);
      const body = await res.json();
      assert.equal(body.code, 'ADMIN_REQUIRED');
    }

    // 4. Administrator passes the RBAC gate (never receives 401 or 403 ADMIN_REQUIRED;
    //    subsequent 4xx errors come from business/approval validation instead).
    const adminInvalidate = await fetch(
      `${baseUrl}/api/repos/${adminSession.id}/release-proposals/prop-admin-1/invalidate-approval`,
      {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          Origin: FRONTEND_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ reason: 'Admin test invalidation' }),
      }
    );
    const invBody = await adminInvalidate.json();
    assert.notEqual(adminInvalidate.status, 401);
    assert.notEqual(invBody.code, 'ADMIN_REQUIRED');

    const adminApprove = await fetch(
      `${baseUrl}/api/repos/${adminSession.id}/release-proposals/prop-admin-1/approve`,
      {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          Origin: FRONTEND_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      }
    );
    const approveBody = await adminApprove.json();
    assert.notEqual(adminApprove.status, 401);
    assert.notEqual(approveBody.code, 'ADMIN_REQUIRED');

    const adminExecute = await fetch(
      `${baseUrl}/api/repos/${adminSession.id}/release-proposals/prop-admin-1/execute`,
      {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          Origin: FRONTEND_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ approvalToken: 'invalid-test-token' }),
      }
    );
    const execBody = await adminExecute.json();
    assert.notEqual(adminExecute.status, 401);
    assert.notEqual(execBody.code, 'ADMIN_REQUIRED');
  } finally {
    await cleanupIngestionSession(userSession.id).catch(() => {});
    await cleanupIngestionSession(adminSession.id).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Flagsmith RBAC: fails closed with 503 when auth is enforced and authService is unavailable', async () => {
  const app = createApp({
    authService: null,
    enforceAuth: true,
    frontendOrigin: FRONTEND_ORIGIN,
    rateLimiters: createApiRateLimiters({ general: { max: 50 }, releaseMutations: { max: 50 } }),
  });
  const { server, baseUrl } = await startServer(app);
  try {
    const res = await fetch(`${baseUrl}/api/repos/any-id/release-proposals/p1/approve`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'AUTH_UNAVAILABLE');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
