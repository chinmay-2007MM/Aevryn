

<div align="center"># Aevryn<div align="center">

### KNOW • EXPLORE • MASTER

**Static codebase intelligence, evidence-grounded AI explanations, and governed feature releases.**

Aevryn helps developers understand unfamiliar repositories, inspect how files and services connect, evaluate change impact before editing, and investigate bugs using source-backed evidence — without executing untrusted repository code.

[Features](#features) · [Architecture](#architecture) · [Supported Languages](#supported-languages) · [Local Setup](#local-setup) · [Environment Variables](#environment-variables) · [Testing](#testing) · [Security](#security-and-privacy) · [License](#license)

</div>

---

## About Aevryn

Understanding an unfamiliar codebase usually requires jumping across dozens of files to piece together entry points, routes, services, data models, and cross-file dependencies. Most AI chat tools summarize code fluently but hide whether a claim comes from actual source lines or guesswork.

**Aevryn** (*KNOW • EXPLORE • MASTER*) brings deterministic static analysis and bounded AI-assisted exploration into a single web workspace. It parses supported code into a structured knowledge graph, traces relationships across files and layers, grounds AI answers in validated source excerpts, and explicitly separates confirmed evidence from inferred relationships and unresolved gaps.

**Intended users:**

- Developers onboarding to unfamiliar JavaScript, TypeScript, or Python repositories.
- Open-source contributors exploring how routes, components, and modules connect.
- Students studying real-world full-stack repository architectures.
- Engineers reviewing change blast radius or triaging bugs before modifying code.

> **Project status:** Active development, intended for **local evaluation and controlled beta testing**. No public hosted demo is currently provided, and production-readiness is not claimed.

---

## Features

Only features implemented and present in the current source tree are listed below. Access level indicates whether a capability works in anonymous public-GitHub preview mode, requires an account, or requires an `admin` role.

| Feature | Access | Summary |
|---|---|---|
| **GitHub & ZIP Ingestion** | GitHub: Preview / Auth<br>ZIP: Account | Clone public `https://github.com/<owner>/<repo>` URLs (shallow, symlinks/submodules disabled, 30 s default timeout) or upload `.zip` archives up to **50 MB** (`MAX_ZIP_SIZE_BYTES=52428800`), with entry-count, uncompressed-size, symlink, and traversal checks. |
| **Repository Overview & Summary** | Preview / Auth | Displays discovered/supported file counts, language breakdown, exclusion counts, and detected framework/entry-point profile. Hides empty discovery boxes when switching to saved repositories without live discovery counts. |
| **Architecture Explorer & System Map** | Preview / Auth | Switch between a layered **System Map** and an interactive `@xyflow/react` dependency graph with layer filters, search, 1-hop neighborhood focus, and click-to-inspect source links. |
| **Read-Only Code Viewer** | Preview / Auth | Session-scoped source drawer displaying bounded line ranges (max 1 MB file, 300 lines, 120 KB response) with strict path-traversal, realpath containment, sensitive-file, and binary exclusions. |
| **Repository AI Assistant** | Preview (5 Q cap) / Auth | Ask natural-language questions backed by intent classification, bounded line-numbered excerpts, `<UNTRUSTED_REPOSITORY_DATA>` prompt delimiting, citation validation (`droppedEvidenceCount`), explicit grounding states, safe zero-dependency Markdown rendering (`safeMarkdown.js`), and deterministic fallback when Gemini is unconfigured or unavailable. |
| **Authenticated Repository Switcher** | Account | Lists and switches between the signed-in user's active ingested repositories (`GET /api/repos`) without re-ingesting, with loading/empty/error/refresh states and stale-request protection. |
| **Data-Flow Tracer** | Account | Traces forward and reverse static paths across UI components, handlers, barrel re-exports, class static methods, `bind`/`call`/`apply`, REST links, verified Python `CALLS` edges, and database operations. |
| **Codebase Time Machine** | Account | Computes direct and transitive reverse-dependency blast radius, risk assessment, and optional AI-assisted change planning. Keeps `traversal.complete` (BFS budget) distinct from `impactCompleteness`. |
| **Bug Investigator** | Account | Accepts bug descriptions, endpoints, error messages, or V8/SpiderMonkey/Python tracebacks. Separates diagnostic evidence from contextual manifests, narrows REST paths when `method + path` is specified, and calibrates diagnosis confidence separately from evidence confidence. |
| **Flagsmith Release Center** | Inspection: Account<br>Mutations: Admin | Optional integration for inspecting Flagsmith projects/features, drafting Time Machine-linked release proposals, requiring explicit `admin` approval via short-lived single-use tokens, running stale-state checks and read-after-write verification, and viewing the release audit timeline. **Production writes are blocked.** |
| **Authentication & Isolation** | Account | Email/password registration and login using Node.js 24+ native **Argon2id**, PostgreSQL-backed sessions storing only SHA-256 token hashes, `HttpOnly`/`SameSite=Lax` cookies (`Secure` in production), optional `BETA_INVITE_CODE` participation gate, and owner-scoped repository isolation. |
| **Anonymous Preview Mode** | No account | Public GitHub repositories only via a separate `HttpOnly` cookie (32-byte random token stored server-side as a SHA-256 hash), 20-minute inactivity TTL, max **1** active preview repo, and max **5** AI assistant questions per preview repo. Supports explicit preview deletion/reset. |
| **Feedback Page** | Public / Auth | Dedicated `/feedback` view with category, optional 1–5 rating, email, subject, repository URL, and message validation (`POST /api/feedback`). Submissions are currently appended to a local JSONL file (`backend/tmp/feedback/submissions.jsonl`), not PostgreSQL. |

### Not Implemented / Excluded

- **No email verification flow:** `email_verified_at` remains `NULL`; `BETA_INVITE_CODE` gates beta participation only.
- **No Google OAuth login routes or UI:** Although the PostgreSQL schema includes an `oauth_identities` table, OAuth sign-in is not implemented.
- **No non-Gemini LLM provider or MongoDB persistence:** `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, and `MONGODB_URI` appear as optional config placeholders in `backend/.env.example` and health output, but active AI features use `@google/genai` (Gemini) and active persistence uses PostgreSQL.
- **No persistent workspace graph storage across restarts:** Active analysis sessions, graphs, traces, chat histories, impact analyses, and release proposals live in backend process memory (see [Known Limitations](#known-limitations)).
- **No AST parsing outside JavaScript, TypeScript, and Python.**

---

## Supported Languages

Based on `backend/src/utils/repositoryFilters.js` and the landing page capability list:

| Tier | Languages / Formats | Extensions & Notes |
|---|---|---|
| **Full static AST analysis** | JavaScript, TypeScript, Python | `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.py`, `.pyi` (JS/TS via `ts-morph`; Python via static parser). |
| **Indexed configs & manifests** | JSON, YAML, TOML, HTML, CSS/SCSS, Markdown, Python manifests | `.json`, `.yaml`, `.yml`, `.toml`, `.html`, `.css`, `.scss`, `.md`, `requirements*.txt`, `poetry.lock`, `uv.lock`, `Pipfile.lock`. Docker Compose YAML supports basic infrastructure discovery. |
| **Inventoried only (no AST parsing)** | 22 recognized languages | Java, Kotlin, Scala, Go, Rust, C, C++, C#, Ruby, PHP, Swift, Objective-C/C++, Shell, R, Dart, Elixir, Lua, Perl, SQL, Vue, Svelte, GraphQL. Counted in source inventory without syntax or dependency parsing. |

---

## Architecture

The diagram below reflects the actual runtime components and data boundaries in `frontend/src/` and `backend/src/`.

```mermaid
flowchart LR
    U["Developer Browser"] --> FE["React 19 + Vite 6 UI"]
    FE -->|"HTTP /api (credentials)"| API["Express 4 API (backend/src/app.js)"]

    API --> SEC["Helmet, CORS, Origin/CSRF Guard & Rate Limiters"]
    SEC --> AUTH["Auth & Preview Middleware"]
    AUTH --> PG[("PostgreSQL 16+ (users, auth_sessions, repositories, analysis_runs)")]

    SEC --> ING["GitHub & ZIP Ingestion (simple-git / adm-zip)"]
    ING --> FS["Private Temp Storage (REPO_TEMP_DIR/uuid)"]

    SEC --> PIPE["Static Analysis Pipeline"]
    PIPE --> JSTS["JS/TS AST (ts-morph)"]
    PIPE --> PY["Python Static Parser"]
    PIPE --> INFRA["Docker Compose YAML Parser"]
    PIPE --> LINK["Route, REST & Architecture Adapters"]
    JSTS --> GRAPH["Knowledge Graph & Call-Site Resolution"]
    PY --> GRAPH
    INFRA --> GRAPH
    LINK --> GRAPH

    GRAPH --> MEM["In-Memory Workspace State (sessions, graphs, traces, chat, impacts, proposals)"]
    MEM --> TOOLS["Data-Flow Tracer · Time Machine · Bug Investigator · Repo Assistant"]
    TOOLS --> GEM["Google Gemini API (optional, @google/genai)"]
    API --> FLAG["Flagsmith Management API (optional, admin mutations, Dev-only)"]
    API --> FB["Feedback JSONL (backend/tmp/feedback/submissions.jsonl)"]
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed component notes, source maps, and trust boundaries.

---

## Technology Stack

Verified from `frontend/package.json` and `backend/package.json`:

| Layer | Packages & Versions |
|---|---|
| **Frontend** | React `^19.0.0`, React DOM `^19.0.0`, Vite `^6.1.1`, Tailwind CSS `^4.0.8` (`@tailwindcss/vite`), Axios `^1.7.9`, `@xyflow/react` `^12.4.4`, `lucide-react` `^0.475.0` |
| **Backend** | Node.js `24+` (ESM), Express `^4.21.2`, Helmet `^8.0.0`, CORS `^2.8.5`, `express-rate-limit` `^8.7.6`, `dotenv` `^16.4.7` |
| **Ingestion & Storage** | `simple-git` `^4.1.0`, `multer` `^2.5.0`, `adm-zip` `^0.6.1`, `pg` `^8.23.1` (PostgreSQL 16+) |
| **Static Analysis** | `ts-morph` `^28.0.0`, built-in zero-dependency Python static parser & Docker Compose YAML parser |
| **AI & Feature Flags** | `@google/genai` `^3.6.1` (optional), Flagsmith Management API via `fetch` (optional) |
| **Testing** | Built-in Node.js test runner (`node --test`) for both backend and frontend |

---

## Local Setup

### Prerequisites

- **Node.js 24 or newer** (required for asynchronous `crypto.argon2` Argon2id password hashing; backend startup fails closed if unavailable).
- **npm** (bundled with Node.js).
- **Git** available on `PATH` (for cloning public GitHub repositories).
- **PostgreSQL 16+** (required for user accounts, login sessions, repository metadata persistence, and mandatory in `NODE_ENV=production`).
- **Google Gemini API key** *(optional)* — enables live AI responses in Repository Assistant, Bug Investigator, and AI-assisted change planning. Deterministic static analysis and fallback answers work without it.

### 1. Clone the repository

```bash
git clone https://github.com/chinmay-2007MM/Toggle-War.git
cd Toggle-War
```

### 2. Create a local PostgreSQL database

Ensure PostgreSQL is running and bound to localhost (`127.0.0.1`), then create a database and user for Aevryn. Schema migrations (`backend/migrations/0001_auth_and_repository_foundation.sql`) run **automatically on backend startup** using a PostgreSQL advisory lock and SHA-256 checksums.

> **Development note:** If `DATABASE_URL` is left blank in `NODE_ENV=development`, the backend starts without PostgreSQL, but registration, login, and authenticated workspace features will report that PostgreSQL is required. In `NODE_ENV=production`, `DATABASE_URL` is strictly mandatory.

### 3. Configure and start the backend

**Windows (PowerShell):**

```powershell
Copy-Item backend/.env.example backend/.env
```

**macOS / Linux (POSIX):**

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env` and set your local values (never commit `backend/.env` or place secrets in `VITE_*` variables):

```dotenv
NODE_ENV=development
HOST=127.0.0.1
PORT=5000
FRONTEND_ORIGIN=http://localhost:5173
DATABASE_URL=postgresql://<db_user>:<db_password>@127.0.0.1:5432/<db_name>
GEMINI_API_KEY=<optional_gemini_api_key>
GEMINI_MODEL=gemini-3.5-flash-lite
```

Install dependencies and start the API server:

```bash
cd backend
npm ci
npm run dev
```

- Default API URL: `http://localhost:5000`
- Health check: `http://localhost:5000/api/health`

### 4. Configure and start the frontend

In a second terminal, from the repository root:

**Windows (PowerShell):**

```powershell
Copy-Item frontend/.env.example frontend/.env
```

**macOS / Linux (POSIX):**

```bash
cp frontend/.env.example frontend/.env
```

Install dependencies and start Vite:

```bash
cd frontend
npm ci
npm run dev
```

- Default UI URL: `http://localhost:5173`
- `frontend/vite.config.js` also proxies `/api` requests to `http://localhost:5000`, and `frontend/.env.example` sets `VITE_API_BASE_URL=http://localhost:5000`.

### 5. First run

1. Open `http://localhost:5173`.
2. Either paste a public GitHub URL in **Workspace** to use **Anonymous Preview** (up to 5 AI questions, 1 active repo, 20-minute TTL), or click **Sign up** to create an account and unlock ZIP uploads (up to 50 MB), repository switching, Data-Flow Tracing, Codebase Time Machine, and Bug Investigator.
3. Optional: to test **Flagsmith Release Center** mutations locally, configure `FLAGSMITH_*` in `backend/.env` and promote your test account to `role = 'admin'` in PostgreSQL (see [BETA_OPERATIONS.md](BETA_OPERATIONS.md)).

### Screenshots
<img width="1917" height="1026" alt="Screenshot 2026-12-31 010236" src="https://github.com/user-attachments/assets/9c83f920-3ca8-4ecc-a3a7-ceb31bf0af96" />
<img width="1917" height="1027" alt="Screenshot 2026-12-31 010251" src="https://github.com/user-attachments/assets/b0ce363b-86a6-49ea-b207-f88ef6e95ac3" />
<img width="1917" height="1032" alt="Screenshot 2026-12-31 010434" src="https://github.com/user-attachments/assets/d77442b9-914c-415b-b821-556757aac03e" /> 
<img width="1917" height="1037" alt="Screenshot 2026-12-31 010530" src="https://github.com/user-attachments/assets/5f65be6a-b838-409f-984d-2bc12f694b47" />
<img width="1865" height="1027" alt="Screenshot 2026-12-31 010810" src="https://github.com/user-attachments/assets/530dad1d-ea55-4a31-b444-721537a87c37" />
<img width="1917" height="1022" alt="Screenshot 2026-12-31 010825" src="https://github.com/user-attachments/assets/557a6895-8e6b-4a29-a0db-5a91e84d3cde" />
<img width="1917" height="1031" alt="Screenshot 2026-12-31 010917" src="https://github.com/user-attachments/assets/e8693544-e92c-4b41-b798-3fe1cc7f8ed6" />
<img width="1917" height="1026" alt="Screenshot 2026-12-31 011013" src="https://github.com/user-attachments/assets/4949aab5-efab-411b-8e80-7680dda7e3e0" />

Genuine application screenshots have not yet been committed under `docs/assets/`. Once captured from a live browser session (with credentials, tokens, emails, and private identifiers redacted), add them under `docs/assets/` and link them here.

---

## Environment Variables

Placeholders only — see [backend/.env.example](backend/.env.example), [backend/src/config/env.js](backend/src/config/env.js), and [frontend/.env.example](frontend/.env.example).

### Backend (`backend/.env`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NODE_ENV` | No | `development` | Runtime mode (`production` enforces PostgreSQL, `Secure` cookies, sanitized errors). |
| `HOST` | No | `0.0.0.0` | Interface bind address (use `127.0.0.1` behind a reverse proxy). |
| `PORT` | No | `5000` | HTTP port (`1`–`65535`). |
| `FRONTEND_ORIGIN` | No | `http://localhost:5173` | Exact allowed origin for credentialed CORS and CSRF `Origin` checks. |
| `TRUST_PROXY` | No | `false` | Reverse proxy trust (`false`, `loopback`, or integer `1`–`3`; boolean `true` is rejected). |
| `SHUTDOWN_TIMEOUT_MS` | No | `10000` | Graceful shutdown timeout in ms. |
| `DATABASE_URL` | **Prod: Yes**<br>Dev: For auth | Unset | PostgreSQL connection URL (`postgres://` or `postgresql://`). |
| `DATABASE_POOL_MAX` | No | `5` | Maximum PostgreSQL pool connections. |
| `DATABASE_CONNECT_TIMEOUT_MS` | No | `5000` | Database connection timeout in ms. |
| `DATABASE_SSL` | No | `false` | Enable TLS for PostgreSQL (`true` / `false`). |
| `REPO_TEMP_DIR` | No | `backend/tmp/sessions` | Private directory for temporary cloned/extracted repositories. |
| `MAX_ZIP_SIZE_BYTES` | No | `52428800` (50 MB) | Maximum uploaded `.zip` file size. |
| `MAX_ZIP_ENTRIES` | No | `5000` | Maximum entries permitted in a `.zip` archive. |
| `MAX_ZIP_UNCOMPRESSED_BYTES` | No | `104857600` (100 MB) | Maximum declared/actual uncompressed ZIP size. |
| `MAX_DISCOVERED_FILES` | No | `5000` | Maximum discovered files accepted per repository. |
| `MAX_FILE_SIZE_BYTES` | No | `1048576` (1 MB) | Maximum single-file size read during discovery/analysis. |
| `GIT_CLONE_TIMEOUT_MS` | No | `30000` | Timeout in ms for shallow GitHub clones. |
| `SESSION_TTL_MS` | No | `3600000` (1 h) | Authenticated repository workspace inactivity TTL. |
| `SESSION_CLEANUP_INTERVAL_MS` | No | `300000` (5 m) | Background sweep interval for expired sessions and orphan directories. |
| `GEMINI_API_KEY` | No | Unset | Backend-only Google Gemini API key for live AI features. |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Configured Gemini model identifier. |
| `AUTH_COOKIE_NAME` | No | `repomind_session` | Authenticated session cookie name. |
| `AUTH_SESSION_IDLE_TTL_MS` | No | `86400000` (24 h) | Login session idle expiration in ms. |
| `AUTH_SESSION_ABSOLUTE_TTL_MS` | No | `604800000` (7 d) | Login session maximum lifetime in ms. |
| `BETA_INVITE_CODE` | No | Unset | Optional high-entropy registration gate code (grants beta participation only; does not verify email). |
| `ANON_COOKIE_NAME` | No | `repomind_anon_session` | Anonymous preview cookie name. |
| `ANON_SESSION_TTL_MS` | No | `1200000` (20 m) | Anonymous preview inactivity TTL in ms. |
| `ANON_MAX_CHAT_QUESTIONS` | No | `5` | Max AI assistant questions per anonymous preview repository. |
| `ANON_MAX_ACTIVE_REPOS` | No | `1` | Max concurrent active preview repositories per anonymous session. |
| `FLAGSMITH_ENABLED` | No | `false` (auto if key set) | Enable optional Flagsmith integration. |
| `FLAGSMITH_API_URL` | No | `https://api.flagsmith.com` | Flagsmith Management API base URL. |
| `FLAGSMITH_ORGANISATION_API_KEY` | No | Unset | Flagsmith Management API key (also checks `FLAGSMITH_MANAGEMENT_API_TOKEN`). |
| `FLAGSMITH_PROJECT_ID` | No | Fallback `56459` | Allowlisted Flagsmith project ID for writes (set explicitly if enabling Flagsmith). |
| `FLAGSMITH_DEV_ENVIRONMENT_ID` | No | Fallback `120776` | Allowlisted Development environment ID. |
| `FLAGSMITH_PRODUCTION_ENVIRONMENT_ID` | No | Fallback `120777` | Blocked Production environment ID. |
| `FLAGSMITH_ENVIRONMENT_KEY` | No | Unset | Optional Flagsmith SDK environment key. |
| `FLAGSMITH_ENVIRONMENT_NAME` | No | Unset | Optional Flagsmith environment display name. |
| `RATE_LIMIT_*_WINDOW_MS` / `RATE_LIMIT_*_MAX` | No | 15 min window | Single-process rate limits for `GENERAL` (120), `INGESTION` (10), `AI` (20), `RELEASE` (30), `AUTH` (15), `ANON_INGESTION` (3), `ANON_ANALYSIS` (10), `ANON_AI` (6). |
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `MONGODB_URI` | No | Unused placeholders | Present in `.env.example` and health status; not used by active AI or DB flows. |

### Frontend (`frontend/.env`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `VITE_API_BASE_URL` | No | `http://localhost:5000` (example) | Backend origin for API calls. Leave unset when serving frontend and `/api` from the same origin behind a reverse proxy. Never store secrets in `VITE_*`. |

---

## Testing

```bash
# Backend unit and regression suites
cd backend
npm test

# Frontend unit tests
cd frontend
npm test

# Frontend production build
cd frontend
npm run build
```

### PostgreSQL integration tests

Two backend test suites require an **isolated, disposable** loopback PostgreSQL test database whose name matches `repomind_test*`:

- `backend/tests/authAndIsolation.integration.test.js`
- `backend/tests/postgres.integration.test.js`

Set `DATABASE_TEST_URL` (for example, `postgresql://<user>:<pass>@127.0.0.1:5432/repomind_test_local`) before running `cd backend && npm test`. When `DATABASE_TEST_URL` is unset, those two suites are reported as **skipped** rather than passed.

### What tests cover

- Ingestion guards (GitHub URL/redirect validation, ZIP signature/size/entry/symlink/bomb error mapping, 50 MB limit).
- File discovery, sensitive/binary exclusions, and read-only Code Viewer containment.
- Authentication, Argon2id hashing, repository ownership isolation, anonymous preview quotas, and admin-only Flagsmith RBAC.
- JS/TS AST parsing (including higher-order `const` exports, project references, path aliases), Python multiline parsing, inheritance (`EXTENDS`), cross-file calls, and dependency classification.
- REST linking, Docker Compose infrastructure discovery, architecture adapters, Data-Flow tracing, Time Machine impact/completeness, Bug Investigator traceback parsing & confidence calibration.
- Repository Assistant evidence grounding, feedback validation, safe Markdown rendering (`safeMarkdown.test.mjs`), System Design Map layout, repository switcher/auth nav helpers, and rate limiting.

### Last verified results (pre-documentation commit `87f3e43`)

These results were recorded on the application code immediately prior to this documentation update (no source code was modified during documentation/licensing):

- Backend suite (`npm test`, `DATABASE_TEST_URL` unset): **310 passed, 0 failed, 2 skipped** (`312` total).
- Frontend suite (`npm test`): **41 passed, 0 failed**.
- Frontend production build (`npm run build`): **Passed**.
- Real PostgreSQL integration suites (disposable PG 16): **14/14 passed** (run prior to final UI commit during Stage M).
- Isolated browser acceptance checks (Stage M Phase 2): **7/7 final read-only checks passed**.

---

## Security and Privacy

Aevryn is built with explicit defensive boundaries, though it does **not** claim an external security audit or perfect protection against every threat:

- **Zero code execution:** Ingested repositories are analyzed statically only — scripts are never run, dependencies are never installed, and containers are never started.
- **Ingestion hardening:** GitHub URLs are restricted to `https://github.com/<owner>/<repo>` with manual redirect re-validation and shallow clones (`core.symlinks=false`, `submodule.recurse=false`, `http.followRedirects=false`). ZIP uploads enforce magic bytes, 50 MB compressed limit, entry count, uncompressed-size bounds (including `entry.getData()` decompression limits mapped to HTTP `413`/`400`), symlink rejection, and path-traversal checks.
- **Authentication & isolation:** Node.js 24+ native Argon2id passwords, SHA-256-hashed session tokens in PostgreSQL, exact-origin credentialed CORS, CSRF `Origin` checks, strict `TRUST_PROXY` validation (no boolean `true`), owner-scoped repository access, and `admin`-only Flagsmith release mutations.
- **Read-only source viewer & AI boundary:** Realpath containment, 1 MB / 300-line / 120 KB bounds, sensitive-file filtering, `<UNTRUSTED_REPOSITORY_DATA>` prompt wrapping, and allowlisted citation validation.
- **Third-party AI disclosure:** When Gemini features are invoked, bounded relevant code excerpts, graph metadata, and user prompts are sent to the Google Gemini API. Secret filtering is best-effort — do not submit regulated secrets or restricted repositories.

Read [SECURITY.md](SECURITY.md) and [BETA_OPERATIONS.md](BETA_OPERATIONS.md) before exposing an instance to other users.

---

## Known Limitations

- **Large monorepos:** Repositories exceeding `MAX_DISCOVERED_FILES=5000` (HTTP `413 FILE_COUNT_LIMIT_EXCEEDED`) or `GIT_CLONE_TIMEOUT_MS=30000` cannot be ingested whole. Aevryn guides users to upload a scoped `.zip` archive (up to 50 MB) targeting a subdirectory or package.
- **Static-analysis coverage:** Full AST analysis covers JavaScript, TypeScript, and Python only. Dynamic imports, runtime `sys.path` mutations, `self.*` dynamic method dispatch, Python list/tuple class references (e.g. `permission_classes = [IsAuthenticated]`), chained TypeScript higher-order builder internals (e.g. `.use(mw)`), and YAML anchors/merges (`<<: *anchor`) are not expanded.
- **In-memory workspace state:** Active repository sessions, graphs, chat history, traces, impact analyses, release proposals, and rate-limit counters live in backend process memory. A backend restart clears active analyses; PostgreSQL preserves users, auth sessions, and repository metadata.
- **Single backend instance:** Horizontal scaling requires moving in-memory workspace state and rate-limit stores to shared infrastructure.
- **File-based feedback storage:** `POST /api/feedback` appends submissions to `backend/tmp/feedback/submissions.jsonl` rather than PostgreSQL.
- **Inactive email verification:** Registration does not verify email ownership (`email_verified_at` remains `NULL`).
- **Legacy internal identifiers:** Some package names (`repomind-backend`, `repomind-frontend`), default cookie names (`repomind_session`, `repomind_anon_session`), `GET /api/health` fields (`service: "repomind-backend"`, `mongodb`, `llm`), and startup log text retain historical `repomind` names for compatibility.
- **Legacy Flagsmith fallback IDs:** `backend/src/config/env.js` keeps fallback numeric IDs for `FLAGSMITH_PROJECT_ID`, `FLAGSMITH_DEV_ENVIRONMENT_ID`, and `FLAGSMITH_PRODUCTION_ENVIRONMENT_ID`; always set them explicitly when enabling Flagsmith.

---

## Project Status & Roadmap

### Implemented
- Public GitHub & 50 MB ZIP ingestion with security guards and scoped-ZIP guidance.
- JS/TS (`ts-morph`), Python static parser, Docker Compose YAML parser, architecture adapters, REST/GraphQL linking, and knowledge graph.
- Layered System Map, interactive React Flow graph, and read-only Code Viewer.
- Repository AI Assistant with validated citations, grounding states, safe Markdown rendering, and fallback mode.
- Data-Flow Tracer, Codebase Time Machine (`impactCompleteness`), and Bug Investigator (JS/TS/Python tracebacks, separated confidence).
- PostgreSQL-backed authentication, owner isolation, anonymous preview mode, authenticated Repository Switcher, Feedback page, and admin-gated Flagsmith Development release governance.

### Future Possibilities (not yet implemented)
- Persist compact analysis/graph snapshots in PostgreSQL so analyzed repositories survive backend restarts.
- Store feedback submissions in PostgreSQL with an operator review interface.
- Email ownership verification and optional OAuth provider sign-in (wiring the existing `oauth_identities` schema table).
- Expanded AST support for additional languages (e.g. Go, Java, Rust).
- Shared rate-limit and session stores for multi-instance deployment.
- Captured UI screenshots under `docs/assets/`.

---

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) and [BETA_OPERATIONS.md](BETA_OPERATIONS.md) for single-VM Linux deployment templates (`deploy/`), HTTPS/Caddy and Cloudflare Tunnel options, `TRUST_PROXY` guidance, PostgreSQL backups, and operational checklists.

---

## Contributing

Contributions, bug reports, and focused improvements are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, include reproduction steps and exact test results, and never submit secrets or private repository data.

---

## Author

**Chinmay Mahajan**

---

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

Copyright (c) 2026 Chinmay Mahajan.

---

<div align="center">

**Aevryn — KNOW • EXPLORE • MASTER**

</div>
