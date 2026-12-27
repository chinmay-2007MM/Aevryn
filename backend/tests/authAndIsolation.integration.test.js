import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import AdmZip from 'adm-zip';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrations.js';
import { createApiRateLimiters } from '../src/middleware/rateLimit.js';
import {
  configureAuthService,
  createAuthService,
  hashSessionToken,
} from '../src/services/authService.js';
import {
  hashPassword,
  parsePhcHash,
  verifyPassword,
} from '../src/services/passwordService.js';
import {
  configureRepositoryStorage,
  createRepositoryStorage,
} from '../src/services/repositoryStorage.js';
import {
  cleanupIngestionSession,
  createIngestionSession,
  saveImpactAnalysisToSession,
  saveReleaseProposalToSession,
  saveTraceToSession,
} from '../src/services/sessionStore.js';

const { Pool } = pg;
const TEST_URL = process.env.DATABASE_TEST_URL || '';
const FRONTEND_ORIGIN = 'http://localhost:5173';

function validateIsolatedLocalTestUrl(value) {
  const url = new URL(value);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('Integration tests require a loopback PostgreSQL host.');
  }
  if (!/^repomind_test[a-z0-9_]*$/i.test(decodeURIComponent(url.pathname.slice(1)))) {
    throw new Error('Integration tests require a database named repomind_test*.');
  }
  return url;
}

function extractCookieValue(setCookieHeader, name) {
  const headers = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader].filter(Boolean);
  for (const h of headers) {
    if (h.startsWith(`${name}=`)) {
      return h.split(';')[0];
    }
  }
  return null;
}

async function startTestServer(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Beta v1 Auth & Isolation: real PostgreSQL end-to-end suite', {
  skip: TEST_URL ? false : 'Set DATABASE_TEST_URL to a disposable loopback repomind_test* database.',
}, async (t) => {
  validateIsolatedLocalTestUrl(TEST_URL);
  const schema = `betav1_${crypto.randomUUID().replaceAll('-', '')}`;
  const adminPool = new Pool({ connectionString: TEST_URL, max: 1, connectionTimeoutMillis: 2000 });
  await adminPool.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({
    connectionString: TEST_URL,
    max: 6,
    connectionTimeoutMillis: 2000,
    options: `-c search_path=${schema}`,
  });
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-betav1-'));
  const inviteCode = 'beta-test-invite-9876';

  const authService = createAuthService(pool, {
    cookieName: 'repomind_session',
    sessionIdleTtlMs: 60 * 60 * 1000,
    sessionAbsoluteTtlMs: 24 * 60 * 60 * 1000,
    betaInviteCode: inviteCode,
  });
  const repoStorage = createRepositoryStorage(pool);
  configureAuthService(authService);
  configureRepositoryStorage(repoStorage);

  const app = createApp({
    authService,
    enforceAuth: true,
    frontendOrigin: FRONTEND_ORIGIN,
    rateLimiters: createApiRateLimiters({
      general: { max: 200 },
      ingestion: { max: 50 },
      aiAndAnalysis: { max: 50 },
      releaseMutations: { max: 50 },
      auth: { max: 12 },
    }),
  });
  const { server, baseUrl } = await startTestServer(app);

  let userACookie = null;
  let userBCookie = null;
  let userARepoId = null;
  let userBRepoId = null;
  let legacyRepoId = null;

  try {
    await runMigrations(pool);

    await t.test('Argon2id PHC hashing, parameter validation, and verification', async () => {
      const hash = await hashPassword('StrongPass!234');
      assert.match(hash, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
      const parsed = parsePhcHash(hash);
      assert.ok(parsed);
      assert.equal(parsed.memory, 65536);
      assert.equal(parsed.passes, 3);
      assert.equal(parsed.parallelism, 1);
      assert.equal(await verifyPassword('StrongPass!234', hash), true);
      assert.equal(await verifyPassword('WrongPass!234', hash), false);
      assert.equal(parsePhcHash('plaintext-not-phc'), null);
    });

    await t.test('registration requires invite code, normalizes email, stores only hashes, leaves email_verified_at NULL', async () => {
      // Missing/invalid invite code rejected
      const badInvite = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
        body: JSON.stringify({ email: 'alice@example.com', password: 'Password123!', inviteCode: 'wrong' }),
      });
      assert.equal(badInvite.status, 403);
      const badBody = await badInvite.json();
      assert.equal(badBody.error.includes(inviteCode), false);

      // Register User A with mixed-case email
      const resA = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
        body: JSON.stringify({ email: '  Alice@Example.COM ', password: 'AlicePassword123!', inviteCode }),
      });
      assert.equal(resA.status, 201);
      const setCookie = resA.headers.getSetCookie?.() || resA.headers.get('set-cookie');
      const cookieStr = Array.isArray(setCookie) ? setCookie.join('; ') : String(setCookie);
      assert.match(cookieStr, /HttpOnly/i);
      assert.match(cookieStr, /SameSite=Lax/i);
      userACookie = extractCookieValue(setCookie, 'repomind_session');
      assert.ok(userACookie);

      const dataA = await resA.json();
      assert.equal(dataA.user.emailVerified, false);
      assert.equal(dataA.user.password_hash, undefined);

      // Confirm DB stores Argon2id hash, NULL email_verified_at, and SHA-256 session token hash
      const dbUser = await pool.query('SELECT email_normalized, password_hash, email_verified_at FROM users WHERE id = $1', [dataA.user.id]);
      assert.equal(dbUser.rows[0].email_normalized, 'alice@example.com');
      assert.match(dbUser.rows[0].password_hash, /^\$argon2id\$/);
      assert.equal(dbUser.rows[0].email_verified_at, null);

      const rawToken = userACookie.split('=')[1];
      const dbSess = await pool.query('SELECT token_hash FROM auth_sessions WHERE user_id = $1', [dataA.user.id]);
      assert.equal(dbSess.rows[0].token_hash, hashSessionToken(rawToken));
      assert.notEqual(dbSess.rows[0].token_hash, rawToken);

      // Duplicate normalized email rejected with 409
      const dup = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
        body: JSON.stringify({ email: 'alice@example.com', password: 'OtherPassword123!', inviteCode }),
      });
      assert.equal(dup.status, 409);

      // Register User B
      const resB = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
        body: JSON.stringify({ email: 'bob@example.com', password: 'BobPassword123!', inviteCode }),
      });
      assert.equal(resB.status, 201);
      userBCookie = extractCookieValue(resB.headers.getSetCookie?.() || resB.headers.get('set-cookie'), 'repomind_session');
      assert.ok(userBCookie);
    });

    await t.test('login, generic invalid credentials, /me, CSRF Origin guard, and logout revocation', async () => {
      // Unknown email vs wrong password return identical generic message
      const unknown = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'WrongPassword123!' }),
      });
      const wrongPw = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
        body: JSON.stringify({ email: 'alice@example.com', password: 'WrongPassword123!' }),
      });
      assert.equal(unknown.status, 401);
      assert.equal(wrongPw.status, 401);
      assert.equal((await unknown.json()).error, (await wrongPw.json()).error);

      // Valid login returns safe profile
      const ok = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
        body: JSON.stringify({ email: 'ALICE@example.com', password: 'AlicePassword123!' }),
      });
      assert.equal(ok.status, 200);
      const loginCookie = extractCookieValue(ok.headers.getSetCookie?.() || ok.headers.get('set-cookie'), 'repomind_session');

      // /me works with valid cookie, fails without
      const meOk = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: loginCookie } });
      assert.equal(meOk.status, 200);
      const meNo = await fetch(`${baseUrl}/api/auth/me`);
      assert.equal(meNo.status, 401);

      // CSRF: mismatched Origin rejected on state-changing request
      const csrfFail = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example.com', Cookie: loginCookie },
      });
      assert.equal(csrfFail.status, 403);

      // Valid logout revokes DB session
      const out = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Origin: FRONTEND_ORIGIN, Cookie: loginCookie },
      });
      assert.equal(out.status, 200);
      const meAfter = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: loginCookie } });
      assert.equal(meAfter.status, 401);
    });

    await t.test('repository ownership, nested resource isolation, legacy NULL-owner block, and delete isolation', async () => {
      // Unauthenticated repo access fails with 401
      const unauth = await fetch(`${baseUrl}/api/repos`);
      assert.equal(unauth.status, 401);

      // User A ingests a ZIP repo
      const zipA = new AdmZip();
      zipA.addFile('secret-a.js', Buffer.from('export const secretA = true;\n'));
      const formA = new FormData();
      formA.append('file', new Blob([zipA.toBuffer()], { type: 'application/zip' }), 'alpha.zip');
      const ingA = await fetch(`${baseUrl}/api/repos/ingest/zip`, {
        method: 'POST',
        headers: { Origin: FRONTEND_ORIGIN, Cookie: userACookie },
        body: formA,
      });
      assert.equal(ingA.status, 200);
      userARepoId = (await ingA.json()).repository.id;

      // Seed nested trace, impact analysis, and release proposal on User A's repo
      saveTraceToSession(userARepoId, { traceId: 'trace-a1', query: 'login', status: 'ok', paths: [] });
      saveImpactAnalysisToSession(userARepoId, { analysisId: 'imp-a1', target: { label: 'secret-a.js' } });
      saveReleaseProposalToSession(userARepoId, { proposalId: 'prop-a1', featureName: 'flag_a' });

      // User B ingests own ZIP repo
      const zipB = new AdmZip();
      zipB.addFile('index-b.js', Buffer.from('export const b = 1;\n'));
      const formB = new FormData();
      formB.append('file', new Blob([zipB.toBuffer()], { type: 'application/zip' }), 'beta.zip');
      const ingB = await fetch(`${baseUrl}/api/repos/ingest/zip`, {
        method: 'POST',
        headers: { Origin: FRONTEND_ORIGIN, Cookie: userBCookie },
        body: formB,
      });
      assert.equal(ingB.status, 200);
      userBRepoId = (await ingB.json()).repository.id;

      // Legacy NULL-owner repo must be inaccessible to authenticated users
      const legacySession = await createIngestionSession({
        name: 'legacy-null-owner',
        source: 'zip',
        ownerUserId: null,
        tempDirRoot: tempRoot,
      });
      legacyRepoId = legacySession.id;

      // List shows ONLY own repos
      const listA = await (await fetch(`${baseUrl}/api/repos`, { headers: { Cookie: userACookie } })).json();
      assert.deepEqual(listA.repositories.map((r) => r.id), [userARepoId]);
      const listB = await (await fetch(`${baseUrl}/api/repos`, { headers: { Cookie: userBCookie } })).json();
      assert.deepEqual(listB.repositories.map((r) => r.id), [userBRepoId]);

      // User B cannot access ANY of User A's resources (all return 404 to prevent ID enumeration)
      const crossChecks = [
        ['GET', `/api/repos/${userARepoId}/analysis`],
        ['GET', `/api/repos/${userARepoId}/graph`],
        ['GET', `/api/repos/${userARepoId}/analyze/status`],
        ['GET', `/api/repos/${userARepoId}/files/content?path=secret-a.js`],
        ['GET', `/api/repos/${userARepoId}/traces`],
        ['GET', `/api/repos/${userARepoId}/traces/trace-a1`],
        ['GET', `/api/repos/${userARepoId}/impact-analyses`],
        ['GET', `/api/repos/${userARepoId}/impact-analyses/imp-a1`],
        ['GET', `/api/repos/${userARepoId}/release-proposals`],
        ['GET', `/api/repos/${userARepoId}/release-proposals/prop-a1`],
        ['GET', `/api/repos/${userARepoId}/release-audit`],
        ['POST', `/api/repos/${userARepoId}/chat`],
        ['POST', `/api/repos/${userARepoId}/investigate`],
        ['DELETE', `/api/repos/${userARepoId}`],
        // Legacy NULL-owner repo also returns 404
        ['GET', `/api/repos/${legacyRepoId}/analysis`],
        ['DELETE', `/api/repos/${legacyRepoId}`],
      ];
      for (const [method, urlPath] of crossChecks) {
        const res = await fetch(`${baseUrl}${urlPath}`, {
          method,
          headers: {
            Cookie: userBCookie,
            Origin: FRONTEND_ORIGIN,
            'Content-Type': 'application/json',
          },
          ...(method === 'POST' ? { body: JSON.stringify({ question: 'hi', description: 'hi' }) } : {}),
        });
        assert.equal(res.status, 404, `Expected 404 for ${method} ${urlPath}, got ${res.status}`);
      }

      // User A CAN access own nested resources and delete own repo
      const ownTraces = await fetch(`${baseUrl}/api/repos/${userARepoId}/traces`, { headers: { Cookie: userACookie } });
      assert.equal(ownTraces.status, 200);
      const delA = await fetch(`${baseUrl}/api/repos/${userARepoId}`, {
        method: 'DELETE',
        headers: { Origin: FRONTEND_ORIGIN, Cookie: userACookie },
      });
      assert.equal(delA.status, 200);
      userARepoId = null;

      // User B's repo remains intact after User A deletes own repo
      const ownB = await fetch(`${baseUrl}/api/repos/${userBRepoId}/analyze/status`, { headers: { Cookie: userBCookie } });
      assert.equal(ownB.status, 200);
    });

    await t.test('expired sessions are rejected and auth rate limit triggers 429', async () => {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
        body: JSON.stringify({ email: 'bob@example.com', password: 'BobPassword123!' }),
      });
      const bobFreshCookie = extractCookieValue(loginRes.headers.getSetCookie?.() || loginRes.headers.get('set-cookie'), 'repomind_session');
      const tokenHash = hashSessionToken(bobFreshCookie.split('=')[1]);
      await pool.query(
        `UPDATE auth_sessions SET idle_expires_at = NOW() - INTERVAL '1 minute' WHERE token_hash = $1`,
        [tokenHash]
      );
      const expiredCheck = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: bobFreshCookie } });
      assert.equal(expiredCheck.status, 401);

      // Auth rate limiter returns 429 once exceeded (max: 12 on this test app)
      let hit429 = false;
      for (let i = 0; i < 15; i += 1) {
        const r = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
          body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong' }),
        });
        if (r.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.equal(hit429, true, 'Expected auth rate limiter to return 429');
    });
  } finally {
    if (userARepoId) await cleanupIngestionSession(userARepoId).catch(() => {});
    if (userBRepoId) await cleanupIngestionSession(userBRepoId).catch(() => {});
    if (legacyRepoId) await cleanupIngestionSession(legacyRepoId, { sessionRoot: tempRoot }).catch(() => {});
    configureAuthService(null);
    configureRepositoryStorage(null);
    await new Promise((resolve) => server.close(resolve));
    await pool.end().catch(() => {});
    await adminPool.query(`DROP SCHEMA "${schema}" CASCADE`).catch(() => {});
    await adminPool.end().catch(() => {});
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
