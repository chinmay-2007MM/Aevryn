<div align="center">

# Aevryn

### KNOW · EXPLORE · MASTER

**Understand unfamiliar codebases. Explore how they fit together. Investigate changes with evidence.**

Aevryn is an AI-assisted codebase exploration platform for developers who need to get oriented in repositories they did not build.

[Features](#what-you-can-do) · [Architecture](docs/ARCHITECTURE.md) · [Local setup](#run-locally) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

</div>

---

## Why Aevryn?

Understanding an unfamiliar codebase is rarely a matter of opening one file. Developers need to discover its structure, follow relationships across modules, understand the impact of changes, and distinguish what the code proves from what is only a hypothesis.

Aevryn brings those exploration workflows into one workspace. It combines static repository analysis with bounded AI-assisted explanations so developers can investigate a codebase without asking an assistant to execute untrusted repository code.

> **Project status:** Active development. Aevryn is currently intended for local evaluation and controlled testing. A public hosted demo and production-readiness are not claimed.

## What you can do

### Explore repository architecture

- Ingest a public GitHub repository and run static analysis.
- Explore a layered **System Map** and switch to an interactive graph.
- Inspect discovered files and source locations through the code viewer.
- Review detected components, relationships and repository metadata.

### Ask questions about a codebase

- Ask natural-language questions about repository structure and implementation.
- Retrieve bounded repository context and source excerpts for AI-assisted answers.
- Inspect evidence, confidence, limitations and follow-up suggestions where available.
- Use deterministic repository context when the configured AI provider is unavailable.

### Trace and investigate

- **Data-Flow Tracer:** explore source-to-target relationships using the repository's analyzed structure.
- **Codebase Time Machine:** inspect dependency impact, affected files, risk signals and suggested implementation/testing work.
- **Bug Investigator:** submit a description, endpoint, error message or JavaScript/TypeScript/Python stack trace for structured investigation.

### Govern feature releases

- Connect an optional Flagsmith account.
- Prepare release proposals linked to impact analysis.
- Require administrator authorization for approval and execution operations.
- Use short-lived, single-use approval tokens and stale-state checks in the release workflow.
- Production Flagsmith writes are blocked by the current implementation.

> Analysis coverage depends on the language, framework, repository structure and relationships the analyzers can resolve. Aevryn may return partial results; an incomplete graph must not be interpreted as proof that a relationship does not exist.

## Screenshots

Add genuine screenshots captured from the running application to `docs/assets/` and embed them here. Recommended captures:

1. Landing page and repository ingestion.
2. Architecture System Map and Interactive Graph.
3. Repository Assistant showing a real answer with its source evidence.
4. Data-Flow Tracer showing a successful trace.
5. Codebase Time Machine showing an impact analysis.
6. Bug Investigator showing confirmed, inferred and unresolved findings.
7. Flagsmith Feature Release Center (with credentials and identifiers redacted).

Do not publish screenshots containing API keys, session cookies, private repository names, email addresses or other sensitive data.

## Technology

| Area | Technologies |
|---|---|
| Frontend | React 19, Vite 6, Tailwind CSS 4, Axios |
| Graph visualization | `@xyflow/react` |
| Backend | Node.js 24+, Express 4 |
| Repository analysis | `ts-morph`, JavaScript/TypeScript analysis services, Python parser integration |
| AI assistance | Google GenAI SDK (`@google/genai`), configurable Gemini model |
| Persistence | PostgreSQL 16+ for accounts, sessions and repository metadata |
| Repository ingestion | `simple-git`, `multer`, `adm-zip` |
| Security and operations | Helmet, CORS, rate limiting, guarded ingestion, graceful shutdown |
| Optional release integration | Flagsmith Management API |

See [Architecture](docs/ARCHITECTURE.md) for the system overview and data boundaries.

## Run locally

### Prerequisites

- Node.js **24 or newer** (the authentication password service uses Node's asynchronous Argon2 support).
- npm.
- Git available on `PATH` for public GitHub repository cloning.
- PostgreSQL for account registration, login and persistent account data.
- A Google Gemini API key for Gemini-backed chat, bug investigation and AI-assisted planning. Some deterministic analysis workflows can run without it.

Aevryn's backend supports a single application instance in the current architecture. Active analysis workspaces and several derived artifacts are held in process memory; see [Known limitations](#known-limitations).

### 1. Get the source

```bash
git clone https://github.com/chinmay-2007MM/Aevryn.git
cd Aevryn
```

### 2. Configure PostgreSQL

Create a PostgreSQL database and a dedicated application user. Keep PostgreSQL bound to localhost for local development. Record the connection URL for the backend environment file.

### 3. Configure the backend

**Windows PowerShell:**

```powershell
Copy-Item backend/.env.example backend/.env
```

Edit `backend/.env` and set at least:

```dotenv
NODE_ENV=development
HOST=127.0.0.1
PORT=5000
FRONTEND_ORIGIN=http://localhost:5173
DATABASE_URL=postgresql://<db_user>:<db_password>@127.0.0.1:5432/<db_name>
GEMINI_API_KEY=<your_gemini_api_key>
GEMINI_MODEL=gemini-3.5-flash-lite
```

Use your own local database credentials. Do not commit `.env` files or put backend secrets in variables prefixed with `VITE_`.

Install and start the backend:

```powershell
cd backend
npm ci
npm run dev
```

The backend listens on `http://localhost:5000` by default. Database initialization and migrations are handled during backend startup. Check `http://localhost:5000/api/health` for the health endpoint.

### 4. Configure and start the frontend

In a second terminal, from the repository root:

```powershell
Copy-Item frontend/.env.example frontend/.env
cd frontend
npm ci
npm run dev
```

The frontend defaults to `http://localhost:5173` and uses `VITE_API_BASE_URL=http://localhost:5000` from `frontend/.env.example`.

### 5. Create an account and explore

Open `http://localhost:5173`, register an account, then ingest a public GitHub repository. ZIP ingestion is account-only. Anonymous preview, when enabled by backend configuration, is limited to public GitHub repositories and has stricter quotas.

### Optional Flagsmith integration

Flagsmith is optional. Leave it unconfigured if you only want to explore repository analysis. To enable it, configure the relevant `FLAGSMITH_*` variables in `backend/.env`. Keep management credentials on the backend only. Release mutation operations are restricted to administrator accounts; review [BETA_OPERATIONS.md](BETA_OPERATIONS.md) before enabling them.

## Tests and build

Backend tests:

```bash
cd backend
npm test
```

Frontend production build:

```bash
cd frontend
npm run build
```

The repository also contains focused backend tests for ingestion guards, authentication and isolation, repository analysis, tracing, impact analysis, bug investigation, AI chat, rate limiting and release governance. Run the commands above against your own configured environment before relying on a result; this README does not claim a test run for your machine.

## Security and privacy

- Aevryn performs static analysis; it does **not** execute code from ingested repositories or install their dependencies.
- Repository files are stored temporarily in a private backend directory and cleaned up according to the configured session lifecycle.
- When AI features are used, bounded relevant source excerpts, graph metadata and prompts may be sent to the configured Google Gemini API. Do not submit secrets, regulated data or repositories whose terms prohibit this processing.
- Ingestion filters and secret detection are best-effort. Do not treat them as a guarantee that every secret will be detected.
- Keep `.env` files, database URLs, API keys, session tokens and Flagsmith credentials out of Git.
- Read [SECURITY.md](SECURITY.md) and [BETA_OPERATIONS.md](BETA_OPERATIONS.md) before exposing an instance to other users.

## Known limitations

- Analysis is static and heuristic in places; language and framework coverage is not universal.
- Repository graphs and traces can be partial. Unsupported syntax, unresolved aliases, dynamic behaviour and framework-specific conventions can limit results.
- Active repository sessions, graphs, chat history, traces, investigations and impact-analysis artifacts are held in backend memory in the current beta architecture. They do not survive a backend restart. Account records, authentication sessions and repository metadata are stored in PostgreSQL; repository working files are stored on disk until cleanup.
- The current deployment guide supports a single backend instance. Horizontal scaling requires moving in-memory workspace state and rate-limit state to shared infrastructure.
- Beta registration does not currently verify email ownership. An invite code, if configured, controls beta participation only.
- Flagsmith integration is optional and its release operations should be tested in a dedicated development environment before use.
- A hosted public demo is not currently provided.

## Deployment

Deployment is intentionally documented separately. Read [DEPLOYMENT.md](DEPLOYMENT.md) and [BETA_OPERATIONS.md](BETA_OPERATIONS.md) before attempting a staging deployment. The deployment guide requires Node.js 24+, PostgreSQL, HTTPS termination and careful proxy configuration. Do not expose the backend or database ports directly to the public internet.

## Contributing

Contributions, bug reports and focused improvements are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), describe the problem and reproduction steps, and avoid submitting repository content or credentials that you do not have permission to share.

## License

No project-level license file was present in the supplied repository snapshot. Until the maintainers select and add a license, do not assume that the source is licensed for reuse, redistribution or commercial use. See [LICENSE_DECISION.md](LICENSE_DECISION.md).

---

<div align="center">

**Aevryn — KNOW · EXPLORE · MASTER**

Built to make unfamiliar codebases easier to understand.

</div>
