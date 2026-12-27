import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import AevrynLogo from './AevrynLogo';

export default function Footer({ health, onNavigate }) {
  const go = (pageId) => {
    onNavigate(pageId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="bg-grid-light border-t border-indigo-200/70 text-zinc-900">
      <div className="mx-auto max-w-7xl px-6 py-16">
        <div className="grid gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <AevrynLogo dark showTagline size="lg" />
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-zinc-600">
              The intelligence layer between understanding a codebase and safely changing it.
              Know. Explore. Master.
            </p>
            <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-white px-3.5 py-1.5 font-mono text-[11px] text-zinc-700 shadow-sm">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Backend {health?.status === 'ok' ? `v${health.version} Online` : 'Status Checked'}
            </div>
          </div>

          <div className="md:col-span-3">
            <div className="font-mono text-[11px] font-semibold tracking-wider text-indigo-900/60 uppercase">
              Platform Pages
            </div>
            <ul className="mt-4 space-y-2.5 text-sm font-medium text-zinc-700">
              <li>
                <button type="button" onClick={() => go('landing')} className="hover:text-violet-700 cursor-pointer">
                  Home & Overview
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('workspace')} className="hover:text-violet-700 cursor-pointer">
                  Repository Workspace
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('release')} className="hover:text-violet-700 cursor-pointer">
                  Feature Release Center
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('about')} className="hover:text-violet-700 cursor-pointer">
                  System Architecture
                </button>
              </li>
            </ul>
          </div>

          <div className="md:col-span-4">
            <div className="font-mono text-[11px] font-semibold tracking-wider text-indigo-900/60 uppercase">
              Ready to Inspect a Repo?
            </div>
            <p className="mt-3 text-sm text-zinc-600">
              Connect any public GitHub URL or upload a ZIP archive to generate a clear,
              interactive system architecture map.
            </p>
            <button
              type="button"
              onClick={() => go('workspace')}
              className="aevryn-btn-primary mt-5 inline-flex items-center gap-2 rounded-full px-5 py-2.5 font-mono text-xs font-semibold text-white transition cursor-pointer"
            >
              Open Workspace
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-indigo-200/80 pt-6 font-mono text-xs text-zinc-500">
          <span>Aevryn · Deterministic AST + Flagsmith Release Governance</span>
          <span>Know. Explore. Master.</span>
        </div>
      </div>
    </footer>
  );
}
