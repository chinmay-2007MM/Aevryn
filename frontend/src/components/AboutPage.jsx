import { ShieldCheck, Cpu, Lock, ArrowRight } from 'lucide-react';

export default function AboutPage({ health, onNavigate }) {
  return (
    <section className="animate-fade-up bg-[#f6f7fb]">
      <div className="aevryn-hero-bg px-6 pt-14 pb-20 text-white">
        <div className="mx-auto max-w-7xl">
          <span className="font-mono text-xs font-semibold tracking-widest text-sky-300 uppercase">
            System Architecture &amp; Security
          </span>
          <h1 className="mt-3 max-w-3xl font-display text-4xl font-bold tracking-tight text-white md:text-5xl">
            Deterministic Intelligence. Human-Approved Releases.
          </h1>
          <p className="mt-4 max-w-3xl text-base leading-relaxed text-indigo-100/80">
            Aevryn never guesses architecture or executes uploaded code. Every dependency,
            execution trace, and impact score is derived from static AST parsing via{' '}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-sky-200">ts-morph</code>,
            while every Flagsmith change requires a 256-bit single-use approval token and
            read-after-write verification.
          </p>
        </div>
      </div>

      <div className="mx-auto -mt-10 max-w-7xl px-6 pb-20">
        <div className="grid gap-5 md:grid-cols-3">
          <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-xs">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-[#394eff]">
              <Cpu className="h-5 w-5" />
            </div>
            <h3 className="mt-4 font-display text-lg font-bold text-slate-950">
              Static AST Engine
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Parses JS/TS/JSX/TSX and Python statically without executing repository scripts.
              Extracts imports, exports, functions, classes, components, and routes.
            </p>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-xs">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
              <Lock className="h-5 w-5" />
            </div>
            <h3 className="mt-4 font-display text-lg font-bold text-slate-950">
              Security Boundaries
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Strict github.com host allowlist, ZIP magic-byte &amp; traversal protection, excluded
              secrets/binaries, and backend-only Flagsmith Management API credentials.
            </p>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-7 shadow-xs">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h3 className="mt-4 font-display text-lg font-bold text-slate-950">
              Verified Releases
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Every release proposal links directly to impact evidence and requires explicit
              human approval with read-after-write verification.
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onNavigate('workspace')}
            className="aevryn-btn-blue inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-white cursor-pointer"
          >
            Go to Repository Workspace
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('release')}
            className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white px-6 py-3 text-sm font-medium text-slate-800 hover:border-slate-500 cursor-pointer"
          >
            Open Feature Release Center
          </button>
        </div>
      </div>
    </section>
  );
}
