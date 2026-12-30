import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Bug,
  CheckCircle2,
  ChevronDown,
  Clock,
  Code2,
  Flag,
  GitBranch,
  Layers,
  Lock,
  Network,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

const ARCH_TABS = [
  {
    id: 'map',
    label: 'System Map',
    title: 'Answers, without the guesswork',
    desc: 'See your entire repository grouped cleanly into architectural stages — UI components, API calls, routes, modules, classes, and packages — with real connection counts.',
    bullets: ['Zero single-column clutter', 'Ranked by connectivity', 'Expand any layer inline'],
  },
  {
    id: 'graph',
    label: 'Interactive Graph',
    title: 'Multi-column dependency clarity',
    desc: 'Switch seamlessly to an interactive React Flow graph with dashed layer zones, color-coded relationship arrows, MiniMap navigation, and neighborhood isolation.',
    bullets: ['Filter by node layer', 'Focus 1-hop neighborhood', 'Highlight active edge paths'],
  },
  {
    id: 'source',
    label: 'Source Viewer',
    title: 'Click any node to verify code',
    desc: 'Every graph node, route, trace hop, and AI citation links directly to the read-only source file and exact line range — strictly contained inside the repository root.',
    bullets: ['Exact line highlighting', 'Path-traversal hardened', 'Strictly read-only access'],
  },
  {
    id: 'polyglot',
    label: 'Polyglot AST',
    title: 'JS, TypeScript & Python unified',
    desc: 'Deterministic static parsing connects React/Next.js frontends to Express, Django, and FastAPI backends without executing a single line of repository code.',
    bullets: ['Shared TypeScript project', 'Mounted Express routers', 'Python & GraphQL linking'],
  },
];

const TRACE_STEPS = [
  { step: 1, title: 'Event Handler · LoginForm.jsx', meta: 'handleSubmit() · L42', pct: '100%', bar: 'bg-[#394eff]', tag: 'DIRECT', tagColor: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { step: 2, title: 'API Client · authApi.js', meta: 'POST /api/auth/login · L18', pct: '100%', bar: 'bg-indigo-500', tag: 'REST CALL', tagColor: 'bg-sky-50 text-sky-700 border-sky-200' },
  { step: 3, title: 'Route · authRoutes.js → controller', meta: 'handleLogin() · L55', pct: '92%', bar: 'bg-violet-500', tag: 'HANDLES ROUTE', tagColor: 'bg-violet-50 text-violet-700 border-violet-200' },
  { step: 4, title: 'Service & DB · authService.js', meta: 'users lookup · L104', pct: '88%', bar: 'bg-emerald-500', tag: 'VERIFIED', tagColor: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
];

const SUPPORTED_CODE_LANGUAGES = [
  { name: 'JavaScript', ext: '.js, .jsx, .mjs, .cjs' },
  { name: 'TypeScript', ext: '.ts, .tsx' },
  { name: 'Python', ext: '.py, .pyi' },
];

const SUPPORTED_CONFIG_FORMATS = [
  { name: 'JSON', ext: '.json' },
  { name: 'YAML', ext: '.yaml, .yml' },
  { name: 'TOML', ext: '.toml' },
  { name: 'HTML', ext: '.html' },
  { name: 'CSS / SCSS', ext: '.css, .scss' },
  { name: 'Markdown', ext: '.md' },
  { name: 'Python Manifests', ext: 'requirements*.txt, poetry.lock, uv.lock, Pipfile.lock' },
];

const INVENTORIED_ONLY_LANGUAGES = [
  'Java', 'Kotlin', 'Scala', 'Go', 'Rust', 'C', 'C++', 'C#', 'Ruby', 'PHP',
  'Swift', 'Objective-C/C++', 'Shell', 'R', 'Dart', 'Elixir', 'Lua', 'Perl',
  'SQL', 'Vue', 'Svelte', 'GraphQL',
];

const FAQ_ITEMS = [
  {
    q: 'Does Aevryn execute any code from analyzed repositories?',
    a: 'Never. Aevryn relies strictly on deterministic static AST analysis, file discovery, and read-only source inspection. Uploaded archives and cloned repositories are never installed, built, or executed.',
  },
  {
    q: 'Can I try Aevryn without creating an account?',
    a: 'Yes. Open the Workspace, paste any public GitHub URL, explore the architecture map and interactive graph, inspect source files, and ask up to 5 AI questions anonymously. Sign up unlocks ZIP uploads, Data-Flow Tracing, Codebase Time Machine, and Bug Investigator.',
  },
  {
    q: 'How does Aevryn keep Flagsmith feature releases safe?',
    a: 'Release proposals link directly to Codebase Time Machine impact analyses. Mutations require explicit administrator authorization, a 256-bit single-use approval token with 5-minute expiry, stale-state hash checks, and read-after-write verification.',
  },
  {
    q: 'What happens to repository excerpts when using AI Assistant?',
    a: 'When you ask a question, run change planning, or use Bug Investigator, only bounded relevant excerpts and graph metadata are sent to the configured Gemini model. If Gemini is unavailable, Aevryn falls back cleanly to deterministic repository intelligence.',
  },
];

export default function LandingPage({ onNavigate }) {
  const [activeArchTab, setActiveArchTab] = useState('map');
  const [openFaq, setOpenFaq] = useState(0);

  const currentTab = ARCH_TABS.find((t) => t.id === activeArchTab) || ARCH_TABS[0];

  return (
    <div className="bg-white text-slate-900">
      {/* 1. SIGNATURE SPLIT HERO (OpenReplay Deep Indigo Gradient + Layered Dashboard Mockup) */}
      <section className="aevryn-hero-bg relative overflow-hidden text-white">
        {/* Subtle diagonal geometric overlay */}
        <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[46%] bg-gradient-to-bl from-indigo-400/10 via-transparent to-transparent lg:block" />

        <div className="mx-auto grid max-w-7xl items-center gap-12 px-6 pt-16 pb-20 lg:grid-cols-12 lg:gap-8 lg:pt-20 lg:pb-24">
          {/* Left Column */}
          <div className="relative z-10 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-300/25 bg-white/[0.06] px-3.5 py-1 font-mono text-[11px] font-medium text-indigo-200">
              <Sparkles className="h-3.5 w-3.5 text-sky-300" />
              <span>Know • Explore • Master</span>
            </div>

            <h1 className="mt-6 font-display text-4xl leading-[1.06] font-bold tracking-tight text-white sm:text-5xl lg:text-[54px]">
              Codebase intelligence &amp; safe releases you control
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-indigo-100/80 sm:text-[17px]">
              See how every file, route, and service connects. Trace execution flows, predict
              change impact before editing, and release features safely with human-approved
              Flagsmith governance.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                type="button"
                onClick={() => onNavigate('workspace')}
                className="aevryn-btn-blue inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-white transition cursor-pointer"
              >
                Analyze a Repo
                <ArrowUpRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('release')}
                className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/[0.05] px-6 py-3 text-sm font-medium text-white backdrop-blur-sm transition hover:border-white/60 hover:bg-white/[0.1] cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 text-sky-300" />
                Release Center
              </button>
            </div>

            <div className="mt-12 border-t border-white/10 pt-6">
              <p className="text-[11px] font-medium tracking-wide text-indigo-200/60">
                Built for modern engineering stacks &amp; open-source teams
              </p>
              <div className="mt-3.5 flex flex-wrap items-center gap-x-6 gap-y-2 font-mono text-xs font-semibold tracking-wider text-indigo-100/75 uppercase">
                <span>TypeScript</span>
                <span>React</span>
                <span>Express</span>
                <span>Python</span>
                <span>Django</span>
                <span>Flagsmith</span>
              </div>
            </div>
          </div>

          {/* Right Column: Layered Crisp White Dashboard Mockups */}
          <div className="relative z-10 lg:col-span-6">
            <div className="relative mx-auto max-w-[560px] lg:mr-[-24px] lg:ml-auto">
              {/* Back-left Analytics Card */}
              <div className="rounded-2xl border border-white/20 bg-white p-4 pb-8 text-slate-900 shadow-[0_28px_70px_-18px_rgba(4,2,20,0.65)] sm:w-[68%]">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-bold text-slate-800">Most connected layers</span>
                  <span className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#394eff]">
                    AST
                  </span>
                </div>
                <div className="mt-4 flex h-24 items-end gap-2.5 sm:pr-12">
                  {[
                    { h: '48%', color: 'bg-indigo-300', label: 'UI' },
                    { h: '88%', color: 'bg-[#394eff]', label: 'Mod' },
                    { h: '64%', color: 'bg-emerald-400', label: 'API' },
                    { h: '54%', color: 'bg-violet-400', label: 'Cls' },
                    { h: '72%', color: 'bg-sky-400', label: 'Pkg' },
                    { h: '40%', color: 'bg-amber-400', label: 'Fn' },
                  ].map((b) => (
                    <div key={b.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                      <div className={`w-full rounded-t-md ${b.color}`} style={{ height: b.h }} />
                      <span className="font-mono text-[9px] text-slate-400">{b.label}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Back-right Sparkline Card */}
              <div className="mt-3 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-[0_24px_60px_-18px_rgba(4,2,20,0.65)] sm:absolute sm:top-6 sm:right-[-16px] sm:mt-0 sm:w-[40%]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-800">Blast radius</span>
                  <span className="text-[10px] font-semibold text-emerald-600">Low risk</span>
                </div>
                <svg viewBox="0 0 180 56" className="mt-2 h-14 w-full" aria-hidden="true">
                  <path
                    d="M4 42 C24 38, 36 18, 56 26 C76 34, 92 10, 112 22 C132 34, 150 14, 176 18"
                    fill="none"
                    stroke="#394eff"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M4 48 C28 44, 48 32, 74 36 C98 40, 118 28, 146 32 C160 34, 168 30, 176 28"
                    fill="none"
                    stroke="#10b981"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                    strokeLinecap="round"
                  />
                </svg>
                <div className="mt-1 flex justify-between font-mono text-[9px] text-slate-400">
                  <span>Direct: 4</span>
                  <span>Transitive: 11</span>
                </div>
              </div>

              {/* Foreground Main Preview Card */}
              <div className="animate-float-slow relative z-10 mt-4 rounded-2xl border border-slate-200/90 bg-white p-5 text-slate-900 shadow-[0_32px_90px_-20px_rgba(4,2,20,0.8)] sm:mt-[-18px] sm:ml-10">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-50 text-[#394eff]">
                      <GitBranch className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        POST /api/auth/login · Trace
                      </div>
                      <div className="font-mono text-[10px] text-slate-400">
                        Verified static path · 4 hops · 0 guesses
                      </div>
                    </div>
                  </div>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700">
                    DIRECT
                  </span>
                </div>

                <div className="mt-3.5 space-y-2">
                  {[
                    { name: 'LoginForm.jsx', detail: 'onSubmit() · L42', dot: 'bg-violet-500' },
                    { name: 'authApi.js', detail: 'axios.post("/login") · L18', dot: 'bg-sky-500' },
                    { name: 'authController.js', detail: 'handleLogin() · L55', dot: 'bg-[#394eff]' },
                    { name: 'authService.js', detail: 'users lookup · L104', dot: 'bg-emerald-500' },
                  ].map((hop) => (
                    <div
                      key={hop.name}
                      className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2 font-mono text-[11px]"
                    >
                      <span className="flex items-center gap-2 font-medium text-slate-800">
                        <span className={`h-2 w-2 rounded-full ${hop.dot}`} />
                        {hop.name}
                      </span>
                      <span className="text-[10px] text-slate-500">{hop.detail}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-3.5 flex items-center justify-between rounded-xl bg-indigo-50/70 px-3.5 py-2 text-[11px]">
                  <span className="font-medium text-indigo-900">
                    Approval token verified · Dev flag ready
                  </span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. CRISP WHITE SECTION HEADLINE */}
      <section className="mx-auto max-w-7xl px-6 pt-20 pb-8 text-center">
        <h2 className="mx-auto max-w-3xl font-display text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
          Observe, trace, and ship changes with total confidence
        </h2>
        <p className="mx-auto mt-3 max-w-2xl text-sm text-slate-600 sm:text-base">
          Four deterministic engineering workflows unified inside one fast, modern workspace.
        </p>
      </section>

      {/* 3. ALTERNATING FEATURE ROW 1: Architecture Intelligence (Tabs + Visual) */}
      <section className="mx-auto max-w-7xl px-6 py-16">
        <div className="grid items-center gap-12 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-mono text-[11px] font-semibold text-[#394eff]">
              <Network className="h-3.5 w-3.5" />
              Architecture Intelligence
            </div>
            <h3 className="mt-4 font-display text-3xl font-bold tracking-tight text-slate-950">
              {currentTab.title}
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-[15px]">
              {currentTab.desc}
            </p>

            {/* Interactive Capability Pill Tabs (matching OpenReplay video) */}
            <div className="mt-6 flex flex-wrap gap-2">
              {ARCH_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveArchTab(tab.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    activeArchTab === tab.id
                      ? 'bg-[#394eff] text-white shadow-sm'
                      : 'border border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <ul className="mt-6 space-y-2 text-sm text-slate-700">
              {currentTab.bullets.map((b) => (
                <li key={b} className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#394eff]" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => onNavigate('workspace', 'architecture')}
              className="mt-7 inline-flex items-center gap-1.5 text-sm font-semibold text-[#394eff] hover:underline cursor-pointer"
            >
              Open Architecture Explorer
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-3xl border border-slate-200 bg-[#f6f7fb] p-6 shadow-sm sm:p-8">
              <div className="mb-4 flex items-center justify-between">
                <span className="font-mono text-xs font-semibold text-slate-700">
                  {currentTab.label} Preview
                </span>
                <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 border border-slate-200">
                  Grouped Layers
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  { title: 'API Calls', count: 14, color: 'border-sky-300 bg-sky-50/70', badge: 'text-sky-700', items: ['GET /repos', 'POST /ingest', 'GET /graph'] },
                  { title: 'API Routes', count: 18, color: 'border-emerald-300 bg-emerald-50/70', badge: 'text-emerald-700', items: ['authRoutes.js', 'repoRoutes.js', 'flagsmith.js'] },
                  { title: 'Core Modules', count: 42, color: 'border-indigo-300 bg-indigo-50/70', badge: 'text-indigo-700', items: ['sessionStore', 'astParser', 'changeImpact'] },
                ].map((zone) => (
                  <div key={zone.title} className={`rounded-2xl border-2 border-dashed p-3.5 ${zone.color}`}>
                    <div className="flex items-center justify-between">
                      <span className="font-display text-xs font-bold text-slate-900">{zone.title}</span>
                      <span className={`font-mono text-[10px] font-bold ${zone.badge}`}>{zone.count}</span>
                    </div>
                    <div className="mt-3 space-y-1.5">
                      {zone.items.map((item) => (
                        <div
                          key={item}
                          className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 font-mono text-[10px] font-medium text-slate-700 shadow-xs"
                        >
                          {item}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. ALTERNATING FEATURE ROW 2: Deep Data-Flow Tracing (Stepped Funnel Visual) */}
      <section className="border-t border-slate-100 bg-[#f8f9fd] py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-6 lg:grid-cols-12">
          <div className="order-2 lg:order-1 lg:col-span-7">
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
              <div className="space-y-3">
                {TRACE_STEPS.map((s) => (
                  <div
                    key={s.step}
                    className="rounded-2xl border border-slate-100 bg-slate-50/70 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white font-mono text-xs font-bold text-slate-700 border border-slate-200">
                          {s.step}
                        </span>
                        <div>
                          <div className="text-sm font-semibold text-slate-900">{s.title}</div>
                          <div className="font-mono text-[11px] text-slate-500">{s.meta}</div>
                        </div>
                      </div>
                      <span className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${s.tagColor}`}>
                        {s.tag}
                      </span>
                    </div>
                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200/70">
                      <div className={`h-full rounded-full ${s.bar}`} style={{ width: s.pct }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="order-1 lg:order-2 lg:col-span-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 font-mono text-[11px] font-semibold text-sky-700">
              <Code2 className="h-3.5 w-3.5" />
              Deep Data-Flow Tracing
            </div>
            <h3 className="mt-4 font-display text-3xl font-bold tracking-tight text-slate-950">
              Follow every hop from UI click to database
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-[15px]">
              Stop grepping across folders. Aevryn traces React event handlers through API calls,
              Express routers, controllers, services, and database queries — tagging every link
              honestly as <strong className="text-slate-900">DIRECT</strong>,{' '}
              <strong className="text-slate-900">INFERRED</strong>, or{' '}
              <strong className="text-slate-900">UNRESOLVED</strong>.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('workspace', 'dataflow')}
              className="mt-7 inline-flex items-center gap-1.5 text-sm font-semibold text-[#394eff] hover:underline cursor-pointer"
            >
              Launch Data-Flow Tracer
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* 5. 4-CARD CAPABILITIES GRID: Time Machine, Releases, AI Assistant & Bug Investigator */}
      <section className="mx-auto max-w-7xl px-6 py-20">
        <div className="mb-10 max-w-2xl">
          <h2 className="font-display text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
            Every tool you need to reason safely about code
          </h2>
          <p className="mt-2.5 text-sm text-slate-600 sm:text-base">
            From impact simulation and flag governance to evidence-grounded AI chat and traceback
            diagnosis.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {/* Card 1: Codebase Time Machine */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-8 shadow-xs transition hover:border-indigo-300 hover:shadow-md">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-[#394eff]">
                <Clock className="h-5 w-5" />
              </div>
              <h3 className="mt-5 font-display text-2xl font-bold text-slate-950">
                Codebase Time Machine
              </h3>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                Select any file or symbol before editing to see direct and transitive dependents,
                impacted routes, risk level, testing checklists, and a deterministic change plan.
              </p>
              <ul className="mt-4 space-y-1.5 text-xs text-slate-600">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#394eff]" />
                  Direct &amp; multi-hop dependency blast radius
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#394eff]" />
                  Automated risk score &amp; file-by-file change plan
                </li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('workspace', 'timemachine')}
              className="mt-6 inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-[#394eff] hover:underline cursor-pointer"
            >
              Predict Change Impact
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* Card 2: Safe Flagsmith Releases */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-8 shadow-xs transition hover:border-indigo-300 hover:shadow-md">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                <Flag className="h-5 w-5" />
              </div>
              <h3 className="mt-5 font-display text-2xl font-bold text-slate-950">
                Safe Flagsmith Releases
              </h3>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                Link impact analyses to real Flagsmith feature flags. Execute changes only with
                admin authorization, 256-bit single-use tokens, and read-after-write verification.
              </p>
              <ul className="mt-4 space-y-1.5 text-xs text-slate-600">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-violet-600" />
                  5-minute expiring cryptographic approval tokens
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-violet-600" />
                  Stale-state hash checks &amp; release audit history
                </li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('release')}
              className="mt-6 inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-[#394eff] hover:underline cursor-pointer"
            >
              Open Release Center
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* Card 3: AI Repository Assistant */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-8 shadow-xs transition hover:border-indigo-300 hover:shadow-md">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                <Sparkles className="h-5 w-5" />
              </div>
              <h3 className="mt-5 font-display text-2xl font-bold text-slate-950">
                AI Repository Assistant
              </h3>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                Ask natural-language questions about architecture, auth flows, routes, and modules.
                Every answer is grounded in real AST, graph, trace, and line-level source evidence
                with clickable citations.
              </p>
              <ul className="mt-4 space-y-1.5 text-xs text-slate-600">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                  Graph-neighborhood retrieval with source citations
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                  Deterministic fallback when AI provider is unavailable
                </li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('workspace', 'assistant')}
              className="mt-6 inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-[#394eff] hover:underline cursor-pointer"
            >
              Ask AI Assistant
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          {/* Card 4: Structured Bug Investigator */}
          <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-8 shadow-xs transition hover:border-indigo-300 hover:shadow-md">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <Bug className="h-5 w-5" />
              </div>
              <h3 className="mt-5 font-display text-2xl font-bold text-slate-950">
                Structured Bug Investigator
              </h3>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                Describe a bug, failing endpoint, or paste a JS/TS or Python traceback. Aevryn
                reconstructs validated execution paths, ranks root-cause candidates, and separates
                evidence confidence from diagnosis confidence.
              </p>
              <ul className="mt-4 space-y-1.5 text-xs text-slate-600">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                  JS/TS &amp; Python traceback parsing (never executed)
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                  Confirmed vs. inferred paths with read-only citations
                </li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('workspace', 'investigate')}
              className="mt-6 inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-[#394eff] hover:underline cursor-pointer"
            >
              Investigate a Bug
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* 5B. SUPPORTED LANGUAGES */}
      <section className="mx-auto max-w-7xl px-6 pb-20">
        <div className="rounded-3xl border border-slate-200 bg-[#f8f9fd] p-8 md:p-10">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-mono text-[11px] font-semibold text-[#394eff]">
                <Code2 className="h-3.5 w-3.5" />
                Language Coverage
              </div>
              <h2 className="mt-3 font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                Supported languages right now
              </h2>
              <p className="mt-2 max-w-2xl text-sm text-slate-600">
                Full static AST analysis is currently focused on JavaScript, TypeScript, and
                Python. Config, markup, and manifest files are indexed automatically, and ZIP
                uploads are supported up to <strong className="text-slate-900">50 MB</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('feedback')}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:border-[#394eff] hover:text-[#394eff] cursor-pointer"
            >
              Request a language
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-7 grid gap-6 lg:grid-cols-3">
            <div className="rounded-2xl border border-emerald-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold tracking-wider text-emerald-700 uppercase">
                  Full AST Analysis
                </span>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700">
                  Parsed
                </span>
              </div>
              <div className="mt-4 space-y-2.5">
                {SUPPORTED_CODE_LANGUAGES.map((lang) => (
                  <div
                    key={lang.name}
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-2"
                  >
                    <span className="text-sm font-semibold text-slate-900">{lang.name}</span>
                    <span className="font-mono text-[11px] text-slate-500">{lang.ext}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-indigo-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold tracking-wider text-[#394eff] uppercase">
                  Config, Web &amp; Manifests
                </span>
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#394eff]">
                  Indexed
                </span>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {SUPPORTED_CONFIG_FORMATS.map((fmt) => (
                  <span
                    key={fmt.name}
                    title={fmt.ext}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700"
                  >
                    {fmt.name}{' '}
                    <span className="font-mono text-[10px] text-slate-400">({fmt.ext})</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold tracking-wider text-slate-600 uppercase">
                  Inventoried Only
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                  No AST yet
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                Recognized in file counts and language breakdowns, but syntax parsing is not yet
                supported:
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {INVENTORIED_ONLY_LANGUAGES.map((lang) => (
                  <span
                    key={lang}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-600"
                  >
                    {lang}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6. SIGNATURE DEEP ROYAL-BLUE CALLOUT BAND (matching OpenReplay 00:32) */}
      <section className="mx-auto max-w-7xl px-6 pb-20">
        <div className="aevryn-callout-bg rounded-3xl px-8 py-14 text-white shadow-xl md:px-14">
          <div className="flex flex-col items-start justify-between gap-8 lg:flex-row lg:items-center">
            <div className="max-w-xl">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold tracking-widest text-indigo-200 uppercase">
                <Layers className="h-3.5 w-3.5" />
                Aevryn Intelligence
              </div>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">
                See every path, not just the error
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-indigo-100/85 sm:text-base">
                Static AST clarity, evidence-grounded AI answers, and bug investigation — built
                so nothing from your repository is ever executed.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onNavigate('workspace')}
                className="rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#1b1160] shadow transition hover:bg-indigo-50 cursor-pointer"
              >
                Start for free
              </button>
              <button
                type="button"
                onClick={() => onNavigate('about')}
                className="rounded-full border border-white/35 bg-white/[0.08] px-6 py-3 text-sm font-medium text-white transition hover:bg-white/[0.16] cursor-pointer"
              >
                Explore architecture
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 7. CLEAN FAQ ACCORDION (matching OpenReplay 00:34–00:36) */}
      <section className="mx-auto max-w-4xl px-6 pb-24">
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
          Frequently asked questions
        </h2>
        <div className="mt-6 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="px-6 py-4">
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                  className="flex w-full items-center justify-between gap-4 py-1 text-left cursor-pointer"
                  aria-expanded={isOpen}
                >
                  <span className="text-sm font-semibold text-slate-900">{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
                      isOpen ? 'rotate-180 text-[#394eff]' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <p className="mt-2.5 pb-1 text-sm leading-relaxed text-slate-600">{item.a}</p>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-6 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <Lock className="h-4 w-4 shrink-0 text-[#394eff]" />
          <span>
            Privacy-first design: repository code is parsed strictly read-only in isolated session
            directories with automatic TTL cleanup.
          </span>
        </div>
      </section>
    </div>
  );
}
