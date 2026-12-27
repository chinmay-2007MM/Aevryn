import { useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  GitCommitHorizontal,
  Network,
  Plus,
  ShieldCheck,
} from 'lucide-react';

const MARQUEE_ROW_1 = [
  { label: 'AST Knowledge Graph', accent: true },
  { label: 'React Flow Explorer', accent: false },
  { label: 'Multi-Hop Data-Flow', accent: true },
  { label: 'Express Route Detection', accent: false },
  { label: 'Codebase Time Machine', accent: true },
  { label: 'Risk Scoring Engine', accent: false },
];

const MARQUEE_ROW_2 = [
  { label: 'Flagsmith Management API', accent: false },
  { label: '256-Bit Approval Tokens', accent: true },
  { label: 'Read-After-Write Verification', accent: false },
  { label: 'Stale-State Protection', accent: true },
  { label: 'ZIP Bomb & SSRF Defense', accent: false },
  { label: 'Zero Code Execution', accent: true },
];

const SERVICE_PILLARS = [
  {
    title: 'Architecture Intelligence',
    subtitle: 'Deterministic ts-morph AST parsing into an interactive React Flow graph.',
    icon: Network,
    targetPage: 'workspace',
    targetTab: 'architecture',
  },
  {
    title: 'Deep Data-Flow Tracing',
    subtitle: 'Trace React handlers → API calls → Express routes → controllers → DB.',
    icon: GitCommitHorizontal,
    targetPage: 'workspace',
    targetTab: 'dataflow',
  },
  {
    title: 'Codebase Time Machine',
    subtitle: 'Predict direct & transitive breakages, risk scores, and change plans.',
    icon: Clock,
    targetPage: 'workspace',
    targetTab: 'timemachine',
  },
  {
    title: 'Safe Flagsmith Releases',
    subtitle: 'Human-approved feature flag changes with read-after-write verification.',
    icon: Flag,
    targetPage: 'release',
    targetTab: null,
  },
];

const WORKSPACE_CARDS = [
  {
    tag: '01 / WORKSPACE',
    title: 'Architecture Explorer',
    desc: 'Inspect files, components, functions, classes, and Express routes in a structured node canvas.',
    bg: 'from-zinc-900 via-[#0d1810] to-black',
    page: 'workspace',
    tab: 'architecture',
  },
  {
    tag: '02 / TRACER',
    title: 'Data-Flow Pathing',
    desc: 'Follow static execution paths with DIRECT, INFERRED, and UNRESOLVED evidence badges.',
    bg: 'from-[#0c1418] via-zinc-900 to-black',
    page: 'workspace',
    tab: 'dataflow',
  },
  {
    tag: '03 / SIMULATOR',
    title: 'Codebase Time Machine',
    desc: 'Simulate edits before writing code. Spot regression risks and generate file-by-file plans.',
    bg: 'from-[#14170c] via-zinc-900 to-black',
    page: 'workspace',
    tab: 'timemachine',
  },
  {
    tag: '04 / GOVERNANCE',
    title: 'Feature Release Center',
    desc: 'Link impact analyses to Flagsmith flags with cryptographic approval and verification.',
    bg: 'from-zinc-900 via-[#111912] to-black',
    page: 'release',
    tab: null,
  },
];

export default function LandingPage({ onNavigate }) {
  const [carouselOffset, setCarouselOffset] = useState(0);

  const shiftCarousel = (dir) => {
    setCarouselOffset((prev) => (prev + dir + WORKSPACE_CARDS.length) % WORKSPACE_CARDS.length);
  };

  const orderedCards = WORKSPACE_CARDS.map(
    (_, idx) => WORKSPACE_CARDS[(idx + carouselOffset) % WORKSPACE_CARDS.length]
  );

  return (
    <div className="animate-fade-up">
      {/* 1. HERO SECTION (Dark WebGL Shader + 3-Tile Triptych + Bold Headline) */}
      <section className="relative mx-auto max-w-7xl px-6 pt-14 pb-24 text-center md:pt-20 md:pb-32">
        {/* 3-Tile Visual Triptych */}
      <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-5">
          {[
            { label: '01 · AST GRAPH', title: 'Structure', accent: 'from-violet-500/35 via-indigo-900/40 to-[#0d0a1f]/90' },
            { label: '02 · TRACE', title: 'Execution', accent: 'from-sky-500/30 via-indigo-900/40 to-[#0d0a1f]/90' },
            { label: '03 · PREDICT', title: 'Impact', accent: 'from-fuchsia-500/30 via-violet-900/40 to-[#0d0a1f]/90' },
          ].map((tile) => (
            <button
              key={tile.label}
              type="button"
              onClick={() => onNavigate('workspace')}
              className={`group relative aspect-[4/3] overflow-hidden rounded-2xl border border-violet-300/20 bg-gradient-to-br ${tile.accent} p-4 text-left backdrop-blur-md transition duration-300 hover:-translate-y-1 hover:border-violet-400/65 hover:shadow-[0_18px_40px_-16px_rgba(139,92,246,0.55)] cursor-pointer`}
            >
              <div className="font-mono text-[9px] tracking-widest text-violet-300 uppercase">
                {tile.label}
              </div>
              <div className="mt-2 font-display text-lg font-semibold text-white sm:text-xl">
                {tile.title}
              </div>
              <ArrowUpRight className="absolute right-3 bottom-3 h-4 w-4 text-zinc-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-sky-300" />
            </button>
          ))}
        </div>

        <h1 className="mx-auto mt-12 max-w-5xl font-display text-5xl leading-[0.98] font-extrabold tracking-tight text-white sm:text-6xl md:text-7xl">
          CODEBASE INTELLIGENCE{' '}
          <span className="aevryn-gradient-text">BUILT TO SHIP.</span>
        </h1>

        <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-zinc-300 sm:text-lg">
          Understand unfamiliar repositories, trace multi-hop execution flows, predict change
          impact with Codebase Time Machine, and ship safely with Flagsmith.
        </p>

        <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => onNavigate('workspace')}
            className="aevryn-btn-primary inline-flex items-center gap-2.5 rounded-full px-7 py-3.5 font-mono text-xs font-bold tracking-wide text-white transition hover:scale-[1.02] cursor-pointer"
          >
            Analyze a Repository
            <ArrowUpRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('release')}
            className="inline-flex items-center gap-2 rounded-full border border-violet-300/25 bg-violet-500/[0.08] px-6 py-3.5 font-mono text-xs font-medium text-white backdrop-blur-md transition hover:border-violet-300/50 cursor-pointer"
          >
            <ShieldCheck className="h-4 w-4 text-violet-300" />
            Flagsmith Release Center
          </button>
        </div>
      </section>

      {/* 2. ABOUT / FLOATING STAGGERED PILLS SECTION (Dark Editorial) */}
      <section className="overflow-hidden border-t border-violet-300/[0.1] bg-[#08061a]/90 py-24 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-6">
          <span className="font-mono text-xs tracking-widest text-violet-300 uppercase">
            About Aevryn
          </span>
          <h2 className="mt-4 max-w-4xl font-display text-2xl leading-snug font-medium text-zinc-200 sm:text-4xl">
            <strong className="aevryn-gradient-text font-extrabold">AEVRYN</strong> builds a deterministic map of your
            codebase — uniting static AST analysis, execution tracing, impact prediction, and
            human-approved feature releases.
          </h2>
        </div>

        <div className="mt-12 space-y-4">
          <div className="animate-marquee-left flex gap-4">
            {[...MARQUEE_ROW_1, ...MARQUEE_ROW_1].map((item, idx) => (
              <span
                key={idx}
                className={`inline-flex items-center gap-2 rounded-full px-6 py-3 font-mono text-xs font-semibold whitespace-nowrap ${
                  item.accent
                    ? 'aevryn-btn-primary text-white'
                    : 'border border-violet-300/15 bg-white/[0.04] text-zinc-200'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                {item.label}
              </span>
            ))}
          </div>

          <div className="animate-marquee-right flex gap-4">
            {[...MARQUEE_ROW_2, ...MARQUEE_ROW_2].map((item, idx) => (
              <span
                key={idx}
                className={`inline-flex items-center gap-2 rounded-full px-6 py-3 font-mono text-xs font-semibold whitespace-nowrap ${
                  item.accent
                    ? 'aevryn-btn-primary text-white'
                    : 'border border-violet-300/15 bg-white/[0.04] text-zinc-200'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                {item.label}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 3. HIGH-CONTRAST LIGHT SECTION WITH AEVRYN VIOLET-INDIGO CARDS */}
      <section className="bg-grid-light py-24 text-zinc-950">
        <div className="mx-auto max-w-7xl px-6">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <h2 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
                Core Capabilities
              </h2>
              <p className="mt-3 max-w-xl text-sm text-zinc-600 sm:text-base">
                Four integrated engineering pillars. Click any capability to launch its live
                interactive workspace.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('about')}
              className="self-start rounded-full border border-indigo-200 bg-white px-4 py-2 font-mono text-xs font-medium text-indigo-900 transition hover:border-violet-500 cursor-pointer md:self-auto"
            >
              View System Architecture ↗
            </button>
          </div>

          <div className="mt-12 grid gap-6 md:grid-cols-2">
            {SERVICE_PILLARS.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <button
                  key={pillar.title}
                  type="button"
                  onClick={() => onNavigate(pillar.targetPage, pillar.targetTab)}
                  className="group relative flex min-h-[190px] flex-col justify-between rounded-3xl bg-gradient-to-br from-violet-600 via-indigo-600 to-blue-600 p-7 text-left text-white shadow-[0_18px_45px_-20px_rgba(99,102,241,0.65)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_24px_55px_-18px_rgba(124,58,237,0.75)] cursor-pointer"
                >
                  <div className="flex items-start justify-between">
                    <h3 className="font-display text-2xl font-bold text-white">
                      {pillar.title}
                    </h3>
                    <ArrowUpRight className="h-5 w-5 text-violet-100 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </div>
                  <div className="mt-6 flex items-end justify-between gap-4">
                    <p className="max-w-sm text-sm leading-relaxed text-violet-100/90">
                      {pillar.subtitle}
                    </p>
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/25 bg-white/10 backdrop-blur-sm">
                      <Icon className="h-6 w-6 text-white" />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. INTERACTIVE WORKSPACE CAROUSEL (Matching Video "Our Work") */}
      <section className="bg-white py-24 text-zinc-950 border-t border-zinc-200">
        <div className="mx-auto max-w-7xl px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
                Interactive Workspaces
              </h2>
              <p className="mt-2 text-sm text-zinc-600">
                Explore live repository intelligence views built with React Flow & Flagsmith.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => shiftCarousel(-1)}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-300 text-zinc-800 transition hover:bg-zinc-100 cursor-pointer"
                aria-label="Previous workspace"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => shiftCarousel(1)}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-300 text-zinc-800 transition hover:bg-zinc-100 cursor-pointer"
                aria-label="Next workspace"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {orderedCards.map((card) => (
              <button
                key={card.title}
                type="button"
                onClick={() => onNavigate(card.page, card.tab)}
                className={`group flex min-h-[290px] flex-col justify-between rounded-3xl bg-gradient-to-br ${card.bg} p-6 text-left text-white transition duration-300 hover:-translate-y-1.5 hover:shadow-xl cursor-pointer`}
              >
                <div>
                  <span className="font-mono text-[10px] tracking-widest text-violet-300">
                    {card.tag}
                  </span>
                  <h3 className="mt-3 font-display text-2xl font-semibold">{card.title}</h3>
                  <p className="mt-3 text-xs leading-relaxed text-zinc-400">{card.desc}</p>
                </div>
                <div className="inline-flex items-center gap-1.5 font-mono text-xs text-sky-300">
                  Launch View
                  <ArrowUpRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
