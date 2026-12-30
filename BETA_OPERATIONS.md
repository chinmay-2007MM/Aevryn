# Aevryn — Beta v1.1 Operations, Privacy & Backup Guide

This document accompanies Aevryn's Beta v1.1 controls (originally built under the name **RepoMind AI**) and covers operational safety, privacy disclosures, durability limitations, backup/restore procedures, and production checklists for a small, controlled beta.

---

## 1. Beta Privacy Notice (Share with Invited Testers)

> **Aevryn Controlled Beta Notice**
> - **Temporary repository storage:** Repositories ingested via GitHub URL or ZIP upload are stored temporarily in isolated UUID directories on the backend server's private disk (`REPO_TEMP_DIR`, mode `0700`) and automatically removed after the configured inactivity TTL (`SESSION_TTL_MS`, default **60 minutes**).
> - **Static analysis only:** Aevryn never executes code, installs dependencies, or runs scripts from ingested repositories.
> - **AI processing disclosure:** When you use the **Repository AI Assistant**, **Bug Investigator**, or AI-assisted **Change Planning**, bounded source-code excerpts, graph metadata, and your prompts are sent to **Google Gemini** (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`) via Google's API to generate grounded explanations. **Do not upload regulated credentials, `.env` secrets, or repositories whose terms prohibit third-party AI processing.** (Aevryn automatically filters `.env`, private keys, binaries, and common secret files, but filtering is best-effort.)
> - **Accounts & email verification:** Beta registration requires a server-side invite code (`BETA_INVITE_CODE`) that grants beta participation only. **Email verification is not yet active** in Beta v1 (`email_verified_at` remains `NULL`). Passwords are stored exclusively as **Argon2id** hashes, and session tokens are stored exclusively as **SHA-256** hashes inside PostgreSQL.
> - **Shared Flagsmith environment:** Read-only Flagsmith inspection requires authentication. Approving, invalidating approvals, or executing releases against the shared Flagsmith Development environment is restricted to **`admin`** accounts only. Production Flagsmith writes are permanently blocked.

---

## 2. Workspace Durability Audit (What Survives a Backend Restart)

| Data | Storage Location | Survives Backend Restart? | Notes |
|---|---|---|---|
| **User accounts (`users`)** | PostgreSQL | **Yes** | Includes Argon2id password hashes, `role`, `status`, `email_verified_at` |
| **Auth sessions (`auth_sessions`)** | PostgreSQL | **Yes** | Users stay signed in across restart until idle/absolute expiry or logout |
| **Repository metadata (`repositories`)** | PostgreSQL | **Yes** | Owner, source type, name, UUID storage ID, lifecycle status |
| **Cloned/extracted repo files** | Private disk (`REPO_TEMP_DIR/<uuid>`) | **Yes (until orphan cleanup)** | Orphan sweeper removes untracked UUID directories older than `SESSION_TTL_MS` |
| **Active in-memory repository sessions** | Backend `Map` (`sessionStore.js`) | **No** | Existing `:repositoryId` requests return `404` after restart |
| **Architecture graphs & analysis results** | Backend memory | **No** | Must re-ingest and re-analyze after restart |
| **Chat history & conversation memory** | Backend memory | **No** | Lost on restart |
| **Data-flow traces** | Backend memory | **No** | Lost on restart |
| **Bug investigations** | Not stored server-side | **No** | Lives only in browser state until refresh/clear |
| **Codebase Time Machine impact analyses** | Backend memory | **No** | Lost on restart |
| **Release proposals, approvals & executions** | Backend memory | **No** | Lost on restart |

**Smallest recommended future persistence step (out of scope for Beta v1.1):**  
Add a single `repository_artifacts` JSONB table (keyed by `repository_id` FK) to persist the latest compact `analysis` summary + `graph` snapshot + `profile`, so returning users can reopen analyzed repositories without re-cloning. Until then, inform beta testers that restarting/redeploying the server clears active workspace analyses.

---

## 3. PostgreSQL Backup & Restore Procedure

Run backups daily (and before every deployment) using `pg_dump` in custom compressed format (`-Fc`):

```bash
# Backup (replace <DB_USER> and <DB_NAME>; store off-host with mode 0600)
pg_dump -U <DB_USER> -d <DB_NAME> -Fc -f "/var/backups/repomind/repomind_$(date +%Y%m%d_%H%M%S).dump"
chmod 600 /var/backups/repomind/repomind_*.dump

# Verify backup archive integrity without modifying any database
pg_restore --list /var/backups/repomind/repomind_YYYYMMDD_HHMMSS.dump | head -n 40

# Restore into a NEW/DISPOSABLE verification database first (never test on production)
createdb -U <DB_USER> repomind_restore_verify
pg_restore -U <DB_USER> -d repomind_restore_verify --no-owner --clean --if-exists /var/backups/repomind/repomind_YYYYMMDD_HHMMSS.dump
psql -U <DB_USER> -d repomind_restore_verify -c "\dt" -c "SELECT version, applied_at FROM schema_migrations;"
```

Keep at least 7 daily backups and verify restoration monthly against a disposable database.

---

## 4. Production Environment Checklist

- [ ] **Runtime:** Node.js **24+** (required for native async `crypto.argon2`; startup fails closed on older Node versions).
- [ ] **`NODE_ENV=production`** (enables `Secure` cookies, production error sanitization, and fail-closed DB requirement).
- [ ] **`DATABASE_URL`** configured to local/private PostgreSQL; `DATABASE_SSL=true` if connecting across a network.
- [ ] **`HOST=127.0.0.1`** (never expose port `5000` directly; reverse proxy via Caddy/Cloudflare Tunnel over HTTPS).
- [ ] **`FRONTEND_ORIGIN`** set to exact HTTPS origin (e.g. `https://beta.example.com`) — required for credentialed CORS and CSRF Origin checks.
- [ ] **`BETA_INVITE_CODE`** generated with high entropy (e.g., `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`). Rotate immediately if leaked. Never commit or log it.
- [ ] **`REPO_TEMP_DIR`** set to a dedicated directory owned by the `repomind` user with mode `0700` and monitored disk space.
- [ ] **`GEMINI_API_KEY`** kept strictly in backend env (never `VITE_*`).
- [ ] **Flagsmith:** Leave `FLAGSMITH_ORGANISATION_API_KEY` unset unless admin-only Development releases are explicitly intended. Promote only trusted accounts to `role = 'admin'` directly via PostgreSQL:
  ```sql
  UPDATE users SET role = 'admin', updated_at = NOW() WHERE email_normalized = 'admin@example.com';
  ```
- [ ] **Single backend instance only** (sessions, graphs, and rate limits are single-process in memory).

---

## 5. HTTPS & Secure Cookie Verification

After deploying behind HTTPS, verify cookies and CSRF checks from an external client:

```bash
# 1. Confirm login returns HttpOnly, Secure, SameSite=Lax cookie
curl -i -s -X POST https://beta.example.com/api/auth/login \
  -H "Content-Type: application/json" \
  -H "Origin: https://beta.example.com" \
  -d '{"email":"tester@example.com","password":"<PASSWORD>"}' | grep -i set-cookie

# 2. Confirm mismatched Origin is rejected with 403
curl -i -s -X POST https://beta.example.com/api/auth/logout \
  -H "Origin: https://evil.example.com" \
  -H "Cookie: repomind_session=<TOKEN>" | head -n 1

# 3. Confirm normal user receives 403 ADMIN_REQUIRED on release approve/execute
curl -i -s -X POST https://beta.example.com/api/repos/<REPO_ID>/release-proposals/<PROP_ID>/approve \
  -H "Origin: https://beta.example.com" \
  -H "Cookie: repomind_session=<NORMAL_USER_TOKEN>" | head -n 20
```

---

## 6. Operational Logging Audit

> *(Note: Some internal identifiers such as cookie names `repomind_session` / `repomind_anon_session`, database/package names, and startup log strings retain historical `repomind` prefixes for compatibility.)*

A static scan across `backend/src/` confirmed only two `console.*` statements exist in production request paths (`server.js`):
- `console.log(\`RepoMind AI backend listening on ${env.host}:${env.port}\`)`
- `console.error(\`[startup] Backend stopped: ${error?.code || 'STARTUP_FAILED'}\`)`

No passwords, session tokens, invite codes, database URLs, Gemini keys, Flagsmith keys, or repository file contents are logged.
