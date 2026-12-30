# Security Policy & Implemented Safeguards

This document summarizes the security controls **currently visible in Aevryn's source code**, along with known limitations. It does **not** claim an external security audit, penetration test, or compliance certification.

## Reporting a Vulnerability

Do not open public issues containing API keys, session cookies, private repository contents, passwords, or database URLs. Report suspected security vulnerabilities privately to the repository maintainer via GitHub security advisories or direct contact.

## Verified Controls in Source

### No Execution of Ingested Code
- Aevryn performs static analysis only (`ts-morph`, static Python parser, indentation-based YAML parser).
- It does not execute scripts, install dependencies, or start containers/services from ingested repositories.

### Authentication & Session Handling (`authService.js`, `passwordService.js`, `middleware/auth.js`)
- Passwords are hashed asynchronously with Node.js native **Argon2id** (`crypto.argon2`, Node.js 24+; defaults: 64 MiB memory, 3 passes, parallelism 1, 16-byte random salt, 32-byte tag). Startup fails closed if native Argon2 is unavailable.
- Session tokens are 32-byte cryptographically random values; only their **SHA-256** hashes are stored in PostgreSQL (`auth_sessions`).
- Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- Invite-code validation uses constant-time comparison (`crypto.timingSafeEqual`) when `BETA_INVITE_CODE` is configured.
- Production startup fails closed if `DATABASE_URL` is missing.
- Credentialed CORS uses exact configured `FRONTEND_ORIGIN`, and cookie-authenticated state-changing requests are protected by Origin/CSRF checks.

### Repository & Preview Isolation (`sessionStore.js`, `repositoryRoutes.js`, `featureReleaseRoutes.js`)
- Authenticated repository records and derived operations enforce owner scoping.
- Legacy records with `NULL` owners are inaccessible to normal authenticated users.
- Anonymous preview access (public GitHub URLs only) uses an `HttpOnly` cookie with a 32-byte random token stored server-side only as a SHA-256 hash, shorter TTL, and separate stricter quotas.
- ZIP uploads, Data-Flow traces, Time Machine analyses, Bug Investigator, and Flagsmith endpoints require authentication.
- Flagsmith approval, invalidation, and execution endpoints require an explicit `admin` role (`requireAdmin`), and production Flagsmith writes are rejected inside `flagsmithService.js` and `featureReleaseExecutionService.js`.

### GitHub URL Validation (`githubService.js`, `utils/pathSecurity.js`)
- Only `https://github.com/<owner>/<repo>[.git]` URLs are accepted.
- Credentials, custom ports, query strings, fragments, and non-`github.com` hosts are rejected.
- HTTP redirects are followed manually (max 3 hops) and re-validated against the same GitHub host policy.
- Shallow clones disable symlinks, submodule recursion, and Git HTTP redirect following (`core.symlinks=false`, `submodule.recurse=false`, `http.followRedirects=false`).

### ZIP Extraction Safety (`zipService.js`, `utils/pathSecurity.js`)
- Checks ZIP magic bytes (`PK`), maximum archive size (default **50 MB**, `MAX_ZIP_SIZE_BYTES=52428800`, enforced by Multer and client-side check), maximum entry count (`5000`), and maximum declared/actual uncompressed bytes (default **100 MB**, ZIP-bomb protection).
- Maps `adm-zip` `entry.getData()` decompression-limit failures and corrupted archive errors cleanly to HTTP `413` / `400`.
- Rejects symbolic link entries, path traversal (`..`), absolute paths, and drive-letter entries.

### Read-Only Source Viewer, Safe Rendering & Sensitive-File Filtering (`repositoryFileService.js`, `utils/repositoryFilters.js`, `utils/safeMarkdown.js`)
- Source file access is strictly read-only, session-scoped, and bounded by file-size (1 MB), line-count (300), and response-size (120 KB) limits.
- Blocks null bytes, multi-pass URL-encoded traversal, backslash/UNC/ADS paths, excluded directories, binary files, sensitive files (such as `.env`), and symlink escapes via realpath containment checks.
- Prompts sent to Gemini wrap repository content inside `<UNTRUSTED_REPOSITORY_DATA>` delimiters and validate model citations against allowlisted non-excluded repository paths.
- Repository Assistant responses render via a zero-dependency plain-token React Markdown renderer (`frontend/src/utils/safeMarkdown.js`) without `dangerouslySetInnerHTML` or raw HTML injection.

### API Abuse Protection & Lifecycle (`middleware/rateLimit.js`, `sessionCleanupService.js`)
- Separate single-process rate limiters protect general API, auth, ingestion, AI/analysis, release mutations, and anonymous preview routes.
- `TRUST_PROXY` rejects boolean `true` and accepts only `false`, `loopback`, or integer hop counts `1–3`.
- Temporary repository directories are automatically removed by the session TTL sweeper when no active operation guard holds the session.

## Known Security Limitations

- **No formal security audit:** This codebase is intended for local evaluation and controlled beta testing.
- **Email verification inactive:** Registration does not verify email ownership (`email_verified_at` remains `NULL`); `BETA_INVITE_CODE` gates beta participation only.
- **Best-effort secret detection:** File filters exclude common sensitive filenames, but secrets embedded inside ordinary source files may still be read or forwarded when AI features are invoked.
- **Third-party AI boundary:** When Gemini features are used, bounded source excerpts, graph metadata, and prompts are sent to the Google Gemini API. Do not submit secrets or restricted repositories.
- **Single-process in-memory state:** Active workspace sessions and rate-limit counters are stored in process memory and do not share state across multiple instances or survive restarts.
- **File-based feedback storage:** `POST /api/feedback` validates payloads and enforces Origin/rate-limit middleware, but appends submissions to `backend/tmp/feedback/submissions.jsonl` on local disk rather than PostgreSQL.
- **TOCTOU / OS filesystem nuances:** Realpath checks and file-size guards mitigate common escape paths, but full container/OS sandboxing is recommended for untrusted multi-tenant deployments.
