# Contributing to Aevryn

Thank you for your interest in contributing to Aevryn. Keep changes focused, preserve existing security boundaries, and document what you actually tested.

## Prerequisites

- **Node.js 24+** (required for native async `crypto.argon2` password hashing)
- **npm**
- **Git** (for cloning and ingesting public GitHub repositories)
- **PostgreSQL 16+** (for account registration, login, and persistent repository metadata)
- **Google Gemini API key** (optional; required only for live AI responses in Repository Assistant, Bug Investigator, and AI-assisted change planning)

## Local Setup

1. Clone the repository and enter the project directory.
2. Copy environment templates without committing secrets:
   - Backend: `Copy-Item backend/.env.example backend/.env` (PowerShell) or `cp backend/.env.example backend/.env` (POSIX).
   - Frontend: `Copy-Item frontend/.env.example frontend/.env` (PowerShell) or `cp frontend/.env.example frontend/.env` (POSIX).
3. Configure `DATABASE_URL` in `backend/.env` to point to your local PostgreSQL database. Database migrations run automatically on backend startup.
4. Install dependencies and start both apps:

```bash
# Terminal 1 — Backend (defaults to http://localhost:5000)
cd backend
npm ci
npm run dev

# Terminal 2 — Frontend (defaults to http://localhost:5173)
cd frontend
npm ci
npm run dev
```

## Available Scripts

### Backend (`backend/package.json`)
- `npm run dev` — start Express server with `node --watch src/server.js`
- `npm start` — start Express server (`node src/server.js`)
- `npm test` — run backend test suite (`node --test tests/*.test.js`)

### Frontend (`frontend/package.json`)
- `npm run dev` — start Vite dev server
- `npm test` — run frontend unit tests (`node --test tests/*.test.mjs`)
- `npm run build` — build production bundle (`vite build`)
- `npm run preview` — preview production bundle locally

## Database Integration Tests

Two backend integration suites require an **isolated, disposable** PostgreSQL test database:

- `Beta v1 Auth & Isolation: real PostgreSQL end-to-end suite`
- `PostgreSQL integration: schema, migrations, repository persistence, ingestion, and shutdown`

Set `DATABASE_TEST_URL` to a disposable loopback database whose name matches `repomind_test*` before running `cd backend && npm test`. When `DATABASE_TEST_URL` is unset, those two suites are **skipped** (not failed or silently passed).

## Guidelines for Changes

- Never commit `.env` files, API keys, database URLs, cookies, or private repository data.
- Never execute code from analyzed repositories inside analysis services.
- Keep static-analysis uncertainty explicit: do not present inferred or unresolved relationships as confirmed runtime execution.
- Add focused regression tests for bug fixes and run `git diff --check` before submitting changes.
- In bug reports or pull requests, include reproduction steps, affected files/features, and exact test results (distinguishing passed, failed, skipped, live AI, and fallback results).

## License

By contributing to Aevryn, you agree that your contributions will be licensed under the project's [MIT License](LICENSE).
