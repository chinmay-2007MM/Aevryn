import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { parseTrustProxyEnv } from '../src/config/env.js';
import { createApiRateLimiters } from '../src/middleware/rateLimit.js';
import {
  generateAnonToken,
  hashAnonToken,
} from '../src/middleware/auth.js';
import {
  cleanupIngestionSession,
  completeIngestionSession,
  createIngestionSession,
  getIngestionSession,
  reservePreviewChatQuota,
} from '../src/services/sessionStore.js';
import { runCleanupCycle } from '../src/services/sessionCleanupService.js';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';

const FRONTEND_ORIGIN = 'http://localhost:5173';
const AUTH_TOKEN = 'valid-auth-token-0000000000000000000000001';
const AUTH_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const fakeAuthService = {
  isInviteRequired: () => true,
  async resolveSession(token) {
    if (token === AUTH_TOKEN) {
      return {
        sessionId: 'sess-auth-1',
        userId: AUTH_USER_ID,
        user: {
          id: AUTH_USER_ID,
          email: 'alice@example.com',
          emailVerified: false,
          role: 'user',
          status: 'active',
        },
      };
    }
    return null;
  },
};

function extractCookie(setCookieHeader, name) {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader].filter(Boolean);
  for (const h of list) {
    if (h.startsWith(`${name}=`)) return h.split(';')[0];
  }
  return null;
}

async function startServer(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function seedPublicPreviewRepo(anonTokenHash, name = 'preview-repo') {
  const session = await createIngestionSession({
    name,
    source: 'github',
    sessionType: 'anonymous_preview',
    anonTokenHash,
    ttlMs: 20 * 60 * 1000,
    maxChatQuestions: 5,
  });
  await fs.writeFile(path.join(session.tempDir, 'index.js'), 'export const hello = "world";\n', 'utf8');
  const discovery = await discoverRepositoryFiles(session.tempDir);
  completeIngestionSession(session.id, discovery);
  return session;
}

test('TRUST_PROXY validation rejects boolean true and isolates distinct client IPs when hop=1', async () => {
  assert.equal(parseTrustProxyEnv(undefined), false);
  assert.equal(parseTrustProxyEnv('false'), false);
  assert.equal(parseTrustProxyEnv('loopback'), 'loopback');
  assert.equal(parseTrustProxyEnv('1'), 1);
  assert.equal(parseTrustProxyEnv('2'), 2);
  assert.throws(() => parseTrustProxyEnv('true'), /boolean true is forbidden/);
  assert.throws(() => parseTrustProxyEnv('9'), /TRUST_PROXY/);

  // 1. trustProxy: false -> spoofed X-Forwarded-For cannot evade rate limit
  const noProxyApp = createApp({
    authService: fakeAuthService,
    enforceAuth: true,
    trustProxy: false,
    frontendOrigin: FRONTEND_ORIGIN,
    rateLimiters: createApiRateLimiters({ anonIngestion: { max: 2 }, ingestion: { max: 2 } }),
  });
  const s1 = await startServer(noProxyApp);
  try {
    const r1 = await fetch(`${s1.baseUrl}/api/repos/ingest/github`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.1' },
      body: JSON.stringify({ repositoryUrl: 'https://evil.example/a/b' }),
    });
    const r2 = await fetch(`${s1.baseUrl}/api/repos/ingest/github`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.2' },
      body: JSON.stringify({ repositoryUrl: 'https://evil.example/a/b' }),
    });
    const r3 = await fetch(`${s1.baseUrl}/api/repos/ingest/github`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.3' },
      body: JSON.stringify({ repositoryUrl: 'https://evil.example/a/b' }),
    });
    assert.notEqual(r1.status, 429);
    assert.notEqual(r2.status, 429);
    assert.equal(r3.status, 429, 'Spoofed X-Forwarded-For must NOT bypass rate limit when trustProxy=false');
  } finally {
    await new Promise((resolve) => s1.server.close(resolve));
  }

  // 2. trustProxy: 1 -> distinct proxied client IPs get independent rate-limit buckets
  const proxyApp = createApp({
    authService: fakeAuthService,
    enforceAuth: true,
    trustProxy: 1,
    frontendOrigin: FRONTEND_ORIGIN,
    rateLimiters: createApiRateLimiters({ anonIngestion: { max: 2 }, ingestion: { max: 2 } }),
  });
  const s2 = await startServer(proxyApp);
  try {
    for (let i = 0; i < 2; i += 1) {
      await fetch(`${s2.baseUrl}/api/repos/ingest/github`, {
        method: 'POST',
        headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
        body: JSON.stringify({ repositoryUrl: 'https://evil.example/a/b' }),
      });
    }
    const blockedIpA = await fetch(`${s2.baseUrl}/api/repos/ingest/github`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
      body: JSON.stringify({ repositoryUrl: 'https://evil.example/a/b' }),
    });
    const allowedIpB = await fetch(`${s2.baseUrl}/api/repos/ingest/github`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20' },
      body: JSON.stringify({ repositoryUrl: 'https://evil.example/a/b' }),
    });
    assert.equal(blockedIpA.status, 429);
    assert.notEqual(allowedIpB.status, 429, 'Independent proxied client IP must have its own bucket');
  } finally {
    await new Promise((resolve) => s2.server.close(resolve));
  }
});

test('Anonymous preview: cookie binding, isolation, quotas, concurrent cap, gated routes, TTL expiry, and delete', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-anon-'));
  const app = createApp({
    authService: fakeAuthService,
    enforceAuth: true,
    frontendOrigin: FRONTEND_ORIGIN,
    rateLimiters: createApiRateLimiters({
      general: { max: 200 },
      ingestion: { max: 20 },
      anonIngestion: { max: 20 },
      aiAndAnalysis: { max: 50 },
      anonAi: { max: 50 },
      releaseMutations: { max: 20 },
      auth: { max: 20 },
    }),
  });
  const { server, baseUrl } = await startServer(app);

  const tokenA = generateAnonToken();
  const hashA = hashAnonToken(tokenA);
  const cookieA = `repomind_anon_session=${tokenA}`;

  const tokenB = generateAnonToken();
  const cookieB = `repomind_anon_session=${tokenB}`;
  const authCookie = `repomind_session=${AUTH_TOKEN}`;

  let anonRepo = null;
  let authRepo = null;
  let legacyRepo = null;

  try {
    // 1. Anonymous ingest request issues HttpOnly SameSite=Lax cookie even on invalid URL check
    const firstTouch = await fetch(`${baseUrl}/api/repos/ingest/github`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ repositoryUrl: 'https://not-github.example/org/repo' }),
    });
    const issued = firstTouch.headers.getSetCookie?.() || firstTouch.headers.get('set-cookie');
    const issuedStr = Array.isArray(issued) ? issued.join('; ') : String(issued);
    assert.match(issuedStr, /repomind_anon_session=/);
    assert.match(issuedStr, /HttpOnly/i);
    assert.match(issuedStr, /SameSite=Lax/i);
    assert.equal(extractCookie(issued, 'repomind_anon_session')?.length > 40, true);

    // Seed anonymous preview repo, authenticated repo, and legacy NULL-owner repo
    anonRepo = await seedPublicPreviewRepo(hashA, 'anon-public');
    authRepo = await createIngestionSession({
      name: 'alice-private',
      source: 'zip',
      ownerUserId: AUTH_USER_ID,
      sessionType: 'authenticated',
    });
    legacyRepo = await createIngestionSession({
      name: 'legacy-null',
      source: 'zip',
      tempDirRoot: tempRoot,
      ownerUserId: null,
    });

    // Verify raw anonymous token is NEVER stored on session object
    const storedAnon = getIngestionSession(anonRepo.id, { touch: false });
    assert.equal(storedAnon.sessionType, 'anonymous_preview');
    assert.equal(storedAnon.anonTokenHash, hashA);
    assert.equal(JSON.stringify(storedAnon).includes(tokenA), false);

    // 2. Anonymous user CAN analyze, read status, graph, analysis, and permitted source file
    const analyzeRes = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/analyze`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookieA },
    });
    assert.equal(analyzeRes.status, 200);
    assert.equal((await fetch(`${baseUrl}/api/repos/${anonRepo.id}/analyze/status`, { headers: { Cookie: cookieA } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/repos/${anonRepo.id}/graph`, { headers: { Cookie: cookieA } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/repos/${anonRepo.id}/analysis`, { headers: { Cookie: cookieA } })).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/api/repos/${anonRepo.id}/files/content?path=index.js`, { headers: { Cookie: cookieA } })).status,
      200
    );

    // 3. One-active-repository enforcement for anonymous cookie
    const secondIngest = await fetch(`${baseUrl}/api/repos/ingest/github`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookieA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ repositoryUrl: 'https://github.com/octocat/Hello-World' }),
    });
    assert.equal(secondIngest.status, 409);
    assert.equal((await secondIngest.json()).code, 'ANON_ACTIVE_REPO_LIMIT');

    // 4. Concurrent atomic chat quota reservation: 8 parallel attempts -> exactly 5 allowed
    const quotaSession = await seedPublicPreviewRepo(hashAnonToken(generateAnonToken()), 'quota-test');
    try {
      const reservations = await Promise.all(
        Array.from({ length: 8 }, async () => reservePreviewChatQuota(quotaSession))
      );
      const allowedCount = reservations.filter((r) => r.allowed).length;
      const blockedCount = reservations.filter((r) => !r.allowed).length;
      assert.equal(allowedCount, 5);
      assert.equal(blockedCount, 3);
    } finally {
      await cleanupIngestionSession(quotaSession.id);
    }

    // 5. HTTP chat enforces 5-question cap (6th returns 429 PREVIEW_CHAT_LIMIT_REACHED)
    storedAnon.chatCount = 5;
    const sixthChat = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/chat`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookieA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'One more question?' }),
    });
    assert.equal(sixthChat.status, 429);
    assert.equal((await sixthChat.json()).code, 'PREVIEW_CHAT_LIMIT_REACHED');

    // 6. Second anonymous browser (different cookie) CANNOT access first browser's repo
    const browserBRead = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/graph`, {
      headers: { Cookie: cookieB },
    });
    assert.equal(browserBRead.status, 404);
    const browserBDelete = await fetch(`${baseUrl}/api/repos/${anonRepo.id}`, {
      method: 'DELETE',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookieB },
    });
    assert.equal(browserBDelete.status, 404);

    // 7. Invalid auth cookie MUST return 401 and NEVER downgrade to anonymous access
    const invalidAuth = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/graph`, {
      headers: { Cookie: `repomind_session=invalid-expired-token; ${cookieA}` },
    });
    assert.equal(invalidAuth.status, 401);
    assert.equal((await invalidAuth.json()).code, 'SESSION_INVALID');

    // 8. Anonymous user CANNOT access authenticated or legacy NULL-owner repos
    assert.equal((await fetch(`${baseUrl}/api/repos/${authRepo.id}/analysis`, { headers: { Cookie: cookieA } })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/repos/${legacyRepo.id}/analysis`, { headers: { Cookie: cookieA } })).status, 404);

    // 9. Authenticated user CANNOT access anonymous preview repo
    assert.equal((await fetch(`${baseUrl}/api/repos/${anonRepo.id}/graph`, { headers: { Cookie: authCookie } })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/repos/${anonRepo.id}`, { method: 'DELETE', headers: { Origin: FRONTEND_ORIGIN, Cookie: authCookie } })).status, 404);

    // 10-12. Account-only endpoints reject anonymous users with 401
    for (const [method, urlPath] of [
      ['GET', '/api/repos'],
      ['POST', '/api/repos/ingest/zip'],
      ['POST', `/api/repos/${anonRepo.id}/trace`],
      ['GET', `/api/repos/${anonRepo.id}/traces`],
      ['POST', `/api/repos/${anonRepo.id}/impact-analysis`],
      ['GET', `/api/repos/${anonRepo.id}/impact-analyses`],
      ['POST', `/api/repos/${anonRepo.id}/investigate`],
      ['GET', '/api/flagsmith/status'],
      ['GET', `/api/repos/${anonRepo.id}/release-proposals`],
      ['POST', `/api/repos/${anonRepo.id}/release-proposals/p1/approve`],
      ['POST', `/api/repos/${anonRepo.id}/release-proposals/p1/execute`],
    ]) {
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: { Origin: FRONTEND_ORIGIN, Cookie: cookieA, 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({}) } : {}),
      });
      assert.equal(res.status, 401, `Expected 401 anonymous for ${method} ${urlPath}, got ${res.status}`);
    }

    // 13. Anonymous user CAN delete own preview repo (and files are removed)
    const deletedDir = anonRepo.tempDir;
    const delRes = await fetch(`${baseUrl}/api/repos/${anonRepo.id}`, {
      method: 'DELETE',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookieA },
    });
    assert.equal(delRes.status, 200);
    await assert.rejects(fs.access(deletedDir));
    anonRepo = null;

    // 14. Anonymous preview session expires after 20-min inactivity TTL and cleans up disk
    const expiring = await seedPublicPreviewRepo(hashA, 'expiring-anon');
    const expiringDir = expiring.tempDir;
    const cycle = await runCleanupCycle({
      nowMs: Date.parse(expiring.lastActivityAt) + 21 * 60 * 1000,
      ttlMs: 60 * 60 * 1000, // Even with 60-min default, anon session's 20-min ttlMs MUST expire it
    });
    assert.ok(cycle.cleaned >= 1);
    await assert.rejects(fs.access(expiringDir));
  } finally {
    if (anonRepo) await cleanupIngestionSession(anonRepo.id).catch(() => {});
    if (authRepo) await cleanupIngestionSession(authRepo.id).catch(() => {});
    if (legacyRepo) await cleanupIngestionSession(legacyRepo.id).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('Anonymous analysis limiter is separate from anonAi chat limiter and quota error interpolates limit', async () => {
  const app = createApp({
    authService: fakeAuthService,
    enforceAuth: true,
    frontendOrigin: FRONTEND_ORIGIN,
    rateLimiters: createApiRateLimiters({
      general: { max: 100 },
      ingestion: { max: 20 },
      anonIngestion: { max: 20 },
      aiAndAnalysis: { max: 20 },
      anonAnalysis: { max: 5 },
      anonAi: { max: 1 },
      releaseMutations: { max: 20 },
      auth: { max: 20 },
    }),
  });
  const { server, baseUrl } = await startServer(app);

  const token = generateAnonToken();
  const hash = hashAnonToken(token);
  const cookie = `repomind_anon_session=${token}`;
  let anonRepo = null;

  try {
    anonRepo = await seedPublicPreviewRepo(hash, 'separate-limiter-repo');
    const stored = getIngestionSession(anonRepo.id, { touch: false });
    stored.maxChatQuestions = 3;
    stored.chatCount = 3;

    // Two analyze calls must NOT consume the anonAi (max=1) bucket
    const a1 = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/analyze`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookie },
    });
    const a2 = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/analyze/start`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookie },
    });
    assert.equal(a1.status, 200);
    assert.ok([200, 202].includes(a2.status), `Expected 200/202 from /analyze/start, got ${a2.status}`);

    // Wait briefly for background analysis started by /analyze/start to release its guard
    for (let i = 0; i < 20; i += 1) {
      const s = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/analyze/status`, {
        headers: { Cookie: cookie },
      });
      const body = await s.json();
      if (body?.analysisJob?.status !== 'running' && body?.analysisJob?.status !== 'queued') {
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    // First chat call should reach controller quota check (PREVIEW_CHAT_LIMIT_REACHED),
    // NOT be blocked by anonAi IP limiter (ANON_AI_RATE_LIMIT_EXCEEDED).
    const chat1 = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/chat`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Testing separate bucket' }),
    });
    assert.equal(chat1.status, 429);
    const chat1Body = await chat1.json();
    assert.equal(chat1Body.code, 'PREVIEW_CHAT_LIMIT_REACHED');
    assert.match(chat1Body.error, /all 3 anonymous preview questions/);
    assert.deepEqual(chat1Body.previewQuota, { used: 3, remaining: 0, limit: 3 });

    // Second chat call hits anonAi IP limiter (max=1)
    const chat2 = await fetch(`${baseUrl}/api/repos/${anonRepo.id}/chat`, {
      method: 'POST',
      headers: { Origin: FRONTEND_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Second chat hits IP limiter' }),
    });
    assert.equal(chat2.status, 429);
    const chat2Body = await chat2.json();
    assert.equal(chat2Body.code, 'ANON_AI_RATE_LIMIT_EXCEEDED');
  } finally {
    if (anonRepo) await cleanupIngestionSession(anonRepo.id).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }
});
