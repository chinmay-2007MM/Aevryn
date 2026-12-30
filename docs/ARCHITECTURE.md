# Aevryn Architecture

This document describes Aevryn's current implementation as inspected in source. It is an engineering overview, not a claim that every analysis path is complete or production-hardened.

## System Context

```mermaid
flowchart LR
    U[Developer] --> FE[React 19 + Vite 6 Frontend]
    FE -->|HTTP /api| API[Express 4 API]
    API --> AUTH[Authentication & Ownership Isolation]
    API --> ING[GitHub & ZIP Ingestion]
    ING --> FS[Private Temporary Storage]
    API --> ANALYSIS[Static Analysis & Graph Pipeline]
    ANALYSIS --> AST[JS/TS AST - ts-morph]
    ANALYSIS --> PY[Python Static Parser]
    ANALYSIS --> INFRA[Docker Compose YAML Parser]
    ANALYSIS --> GRAPH[Knowledge Graph & Linkers]
    GRAPH --> MEM[In-Memory Workspace State]
    API --> PG[(PostgreSQL 16+)]
    API --> AI[Google Gemini API - optional]
    API --> FLAG[Flagsmith Management API - optional]
    API --> FB[Feedback JSONL Store]
    FE --> VIEW[React Flow Visualizations]
```

## Main Components

### Frontend (`frontend/`)

React 19, Vite 6, Tailwind CSS 4, Axios, and `@xyflow/react`. Primary workspace surfaces:

- Landing page and product overview (`LandingPage.jsx`, `HeroSection.jsx`, `AboutPage.jsx`).
- Authentication gate and navigation (`AuthGate.jsx`, `Navbar.jsx`).
- Repository summary and profile view (`RepositorySummary.jsx`).
- Authenticated repository switcher (`RepositorySwitcher.jsx`).
- Architecture System Map & interactive graph (`ArchitectureExplorer.jsx`, `ArchitectureMapView.jsx`).
- Data-Flow Tracer (`DataFlowExplorer.jsx`).
- Repository AI Assistant with evidence grounding state and safe zero-dependency Markdown rendering (`RepositoryAssistant.jsx`, `utils/assistantEvidence.js`, `utils/safeMarkdown.js`).
- Codebase Time Machine (`components/time-machine/`).
- Bug Investigator (`BugInvestigator.jsx`).
- Read-only Code Viewer drawer (`CodeViewerDrawer.jsx`).
- Flagsmith Feature Release Center & release audit history (`components/release/`).
- Feedback submission page (`FeedbackPage.jsx`).
- Brand favicons (`public/favicon.svg`, `public/favicon.ico`).

API calls are centralized in `frontend/src/services/api.js`.

### Backend (`backend/`)

Assembled in `backend/src/app.js` and `backend/src/routes/index.js`:

- **Health:** `GET /api/health` (`health.routes.js`).
- **Authentication:** registration, login, logout, current-user session, and auth config (`authRoutes.js`).
- **Repository & analysis:** GitHub/ZIP ingestion, async analysis with progress/cancellation, graph, summary, file content viewer, and cleanup (`repositoryRoutes.js`).
- **AI & investigation:** repository chat and structured bug investigation (`repositoryChatRoutes.js`).
- **Feature releases:** proposal, approval, invalidation, execution, and audit timeline (`featureReleaseRoutes.js`).
- **Flagsmith inspection:** authenticated read-only discovery (`flagsmithRoutes.js`).
- **Feedback:** public/authenticated submission endpoint appending validated JSONL records to `backend/tmp/feedback/submissions.jsonl` (`feedbackRoutes.js`, `feedbackService.js`).

Security middleware includes Helmet, exact-origin credentialed CORS, CSRF/Origin checks for state-changing requests, authentication and admin role middleware, scoped rate limiters, and graceful shutdown.

### Repository Ingestion & Static Analysis

1. **Ingestion (`githubService.js`, `zipService.js`):** Public GitHub URLs (with strict host/protocol/redirect validation and shallow clones with symlinks and submodule recursion disabled) and account-authenticated ZIP uploads up to **50 MB** default (`MAX_ZIP_SIZE_BYTES=52428800`, with signature, entry count, declared/actual uncompressed size including `entry.getData()` decompression limits mapped to HTTP `413`/`400`, symlink, and traversal guards). Files are written to isolated UUID directories on private disk.
2. **Discovery & Profiling (`fileDiscoveryService.js`, `repositoryProfileService.js`):** Categorizes discovered files, excludes sensitive/binary/ignored paths, parses manifests and READMEs (stripping badge noise), detects workspace/monorepo layouts, and identifies JS/TS and Python framework entry points (`FastAPI`, `Flask`, Django WSGI/ASGI, `manage.py`, `__main__`).
3. **JS/TS Analysis (`astParserService.js`, `dependencyResolverService.js`, `callSiteResolutionService.js`):** Uses a shared `ts-morph` project to extract functions, classes, React components, imports, exports (including higher-order `const` exports), re-exports, routes, and binding-aware call sites across project references and path aliases.
4. **Python Analysis (`pythonParserService.js`):** Purely static, zero-dependency parser supporting single-line and multiline `def`/`async def` signatures, nested annotations, imports/aliases, classes and inheritance (`EXTENDS` edges), Django/FastAPI/Strawberry constructs, `Depends(...)` / `Annotated[..., Depends(...)]` references, and conservative dependency classification (local, stdlib, declared third-party, unresolved, ambiguous).
5. **REST & Cross-Language Linking (`routeAnalysisService.js`, `restApiLinkerService.js`, `architectureAdapters.js`):** Links frontend API calls (including Hey API / Axios / `fetch`) to mounted Express/FastAPI routes and links GraphQL operations where statically provable. Framework-specific signals require framework evidence (for example, FastAPI `@router.*` decorators do not trigger Django Ninja signals).
6. **Infrastructure Discovery (`infrastructureDiscoveryService.js`):** Indentation-based Docker Compose YAML parser extracting services, roles (`database`, `reverse_proxy`, `mail`, `service`), `depends_on`, Traefik `ROUTES_TO` rules (when `traefik.enable=true`), and `CONNECTS_TO` database links from `DATABASE_URL` / engine modules.
7. **Graph Construction (`repositoryGraphService.js`):** Produces nodes and evidence-backed edges while deduplicating repeated identical `(source, type, target, callerNodeId)` `CALLS` edges (retaining `occurrenceCount` and `evidenceLocations`) and tracking analysis completeness separately across discovery, parsing, and dependency resolution.

### Developer Tools

- **Data-Flow Tracer (`dataFlowTracingService.js`):** Traces components, handlers, barrel re-exports, class static methods, `Function.prototype.{bind,call,apply}` references, REST links, verified Python `CALLS` graph edges, and confirmed/inferred database operations. Exact-target queries stay scoped to the requested file/symbol.
- **Codebase Time Machine (`changeImpactService.js`, `changePlanningService.js`):** Computes direct/transitive reverse-dependency impacts, affected routes/components, and transparent risk scoring. Keeps `traversal.complete` (`scope: 'bfs_budget_only'`) explicitly distinct from `impactCompleteness` / `analysisCompleteness.complete`.
- **Repository Assistant (`questionClassifier.js`, `repositoryContextService.js`, `repositoryChatService.js`):** Classifies intent (`repository_overview`, `authentication`, `database_models`, `api_routing`, `general_knowledge`, `follow_up`, etc.), retrieves bounded line-numbered excerpts (including `compose*.yml` for deployment/overview queries, auth hooks + security modules for auth queries, and bounded model windows for DB queries), validates Gemini citations against real allowlisted repository paths and line bounds, tracks `droppedEvidenceCount`, and surfaces visible vs. suppressed vs. unverified grounding states in the UI.
- **Bug Investigator (`codeInvestigationService.js`):** Supports V8/SpiderMonkey/Python tracebacks, separates diagnostic evidence from contextual manifests, narrows REST `executionPaths` to exact `method + path` when supplied, and calibrates diagnosis confidence separately from evidence confidence (capping missing-evidence-only reports at `low`).
- **System Design Map (`architectureLayout.js`, `ArchitectureMapView.jsx`):** Aggregates graph nodes/edges into layered architectural columns and cross-layer flows for `@xyflow/react`.
- **Flagsmith Integration (`flagsmithService.js`, `featureReleaseExecutionService.js`, `releaseAuditService.js`):** Optional Development-environment feature-release workflow requiring explicit admin authorization, single-use approval tokens, stale-state checks, and read-after-write verification. Production writes are blocked.

## Static Analysis vs. Runtime Boundaries

- Aevryn performs **static analysis only**. It never executes uploaded repository code, installs target-repository dependencies, or starts target-repository services.
- A static edge (`resolved`, `inferred`, or `unresolved`) does **not** prove a code path executes at runtime.
- Dynamic imports, computed property calls, runtime `sys.path` mutations, YAML anchors/merges (`<<: *anchor`), runtime environment interpolation, and unsupported languages (such as Go) remain unresolved or outside AST coverage.
- Active graphs, chat histories, traces, investigations, and release proposals are held in backend process memory and do not survive a server restart. PostgreSQL stores user accounts, authentication sessions, and repository metadata. The current architecture supports a single backend instance.

## Source Map

| Concern | Location |
|---|---|
| Frontend entry & state | `frontend/src/App.jsx` |
| Frontend API client | `frontend/src/services/api.js` |
| System Design Map layout | `frontend/src/utils/architectureLayout.js` |
| Backend app & routing | `backend/src/app.js`, `backend/src/routes/index.js` |
| Ingestion & file safety | `backend/src/services/githubService.js`, `zipService.js`, `utils/pathSecurity.js` |
| Auth & DB foundation | `backend/src/services/authService.js`, `passwordService.js`, `backend/src/db/` |
| Graph & infrastructure | `backend/src/services/repositoryGraphService.js`, `infrastructureDiscoveryService.js` |
| JS/TS & Python analysis | `backend/src/services/astParserService.js`, `pythonParserService.js`, `callSiteResolutionService.js` |
| Tracing & impact | `backend/src/services/dataFlowTracingService.js`, `changeImpactService.js` |
| Assistant & Bug Investigator | `backend/src/services/repositoryChatService.js`, `repositoryContextService.js`, `codeInvestigationService.js` |
| Flagsmith release controls | `backend/src/services/flagsmithService.js`, `featureReleaseExecutionService.js`, `releaseAuditService.js` |
| Feedback & safe Markdown | `backend/src/routes/feedbackRoutes.js`, `services/feedbackService.js`, `frontend/src/utils/safeMarkdown.js` |
