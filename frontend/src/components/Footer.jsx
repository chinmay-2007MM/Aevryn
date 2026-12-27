import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import AevrynLogo from './AevrynLogo';

export default function Footer({ health, onNavigate }) {
  const go = (pageId, tabId = null) => {
    onNavigate(pageId, tabId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="border-t border-slate-200 bg-white text-slate-900">
      <div className="mx-auto max-w-7xl px-6 pt-14 pb-10">
        {/* Top Soft CTA Card matching OpenReplay footer banner */}
        <div className="rounded-3xl border border-slate-200/80 bg-[#f4f5fa] px-8 py-12 md:px-14">
          <div className="flex flex-col items-start justify-between gap-8 md:flex-row md:items-center">
            <div>
              <h2 className="font-display text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
                Master your codebase
                <br />
                with clarity
              </h2>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => go('workspace')}
                  className="aevryn-btn-blue inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
                >
                  Analyze a Repo
                  <ArrowUpRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => go('release')}
                  className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white px-6 py-2.5 text-sm font-medium text-slate-800 transition hover:border-slate-500 cursor-pointer"
                >
                  Release Center
                </button>
              </div>
            </div>

            <div className="flex flex-col items-start gap-4 md:items-end">
              <AevrynLogo dark showTagline size="lg" />
            </div>
          </div>
        </div>

        {/* 5-Column Clean Sitemap */}
        <div className="mt-14 grid gap-10 sm:grid-cols-2 md:grid-cols-5">
          <div>
            <div className="text-xs font-semibold text-slate-950">Platform</div>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>
                <button type="button" onClick={() => go('landing')} className="hover:text-[#394eff] cursor-pointer">
                  Overview
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('workspace')} className="hover:text-[#394eff] cursor-pointer">
                  Workspace
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('release')} className="hover:text-[#394eff] cursor-pointer">
                  Release Center
                </button>
              </li>
            </ul>
          </div>

          <div>
            <div className="text-xs font-semibold text-slate-950">Capabilities</div>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>
                <button type="button" onClick={() => go('workspace', 'architecture')} className="hover:text-[#394eff] cursor-pointer">
                  System Map & Graph
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('workspace', 'dataflow')} className="hover:text-[#394eff] cursor-pointer">
                  Data-Flow Tracing
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('workspace', 'timemachine')} className="hover:text-[#394eff] cursor-pointer">
                  Codebase Time Machine
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('workspace', 'investigate')} className="hover:text-[#394eff] cursor-pointer">
                  Bug Investigator
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('workspace', 'assistant')} className="hover:text-[#394eff] cursor-pointer">
                  AI Assistant
                </button>
              </li>
            </ul>
          </div>

          <div>
            <div className="text-xs font-semibold text-slate-950">For Teams</div>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>
                <button type="button" onClick={() => go('workspace')} className="hover:text-[#394eff] cursor-pointer">
                  Engineering
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('about')} className="hover:text-[#394eff] cursor-pointer">
                  Architecture Reviews
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('release')} className="hover:text-[#394eff] cursor-pointer">
                  Release Managers
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('workspace')} className="hover:text-[#394eff] cursor-pointer">
                  Open-Source Contributors
                </button>
              </li>
            </ul>
          </div>

          <div>
            <div className="text-xs font-semibold text-slate-950">Architecture</div>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>
                <button type="button" onClick={() => go('about')} className="hover:text-[#394eff] cursor-pointer">
                  Static AST Engine
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('about')} className="hover:text-[#394eff] cursor-pointer">
                  Read-Only Code Viewer
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('about')} className="hover:text-[#394eff] cursor-pointer">
                  Polyglot Analysis
                </button>
              </li>
            </ul>
          </div>

          <div>
            <div className="text-xs font-semibold text-slate-950">Security</div>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>Zero Code Execution</li>
              <li>256-Bit Approval Tokens</li>
              <li>Owner-Scoped Isolation</li>
              <li>Read-After-Write Checks</li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-6 text-xs text-slate-500">
          <div className="inline-flex items-center gap-2 font-mono">
            <ShieldCheck className="h-4 w-4 text-slate-400" />
            <span>Static analysis only · No uploaded code executed</span>
          </div>
          <span>© {new Date().getFullYear()} Aevryn. Know. Explore. Master.</span>
        </div>
      </div>
    </footer>
  );
}
