import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bug,
  ChevronDown,
  Clock,
  Code2,
  Flag,
  GitCommitHorizontal,
  Layers,
  LogOut,
  Menu,
  Network,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { getNavbarAuthState } from '../utils/authNav';
import AevrynLogo from './AevrynLogo';

const CORE_MENU_ITEMS = [
  {
    title: 'Architecture Intelligence',
    desc: 'Interactive system map & multi-column dependency graph.',
    icon: Network,
    page: 'workspace',
    tab: 'architecture',
  },
  {
    title: 'Data-Flow Tracing',
    desc: 'Trace UI events through API calls, routes, and services.',
    icon: GitCommitHorizontal,
    page: 'workspace',
    tab: 'dataflow',
  },
  {
    title: 'Codebase Time Machine',
    desc: 'Predict blast radius, risk scores, and step-by-step plans.',
    icon: Clock,
    page: 'workspace',
    tab: 'timemachine',
  },
];

const FEATURE_MENU_ITEMS = [
  { label: 'AI Repository Assistant', icon: Sparkles, page: 'workspace', tab: 'assistant' },
  { label: 'Bug Investigator', icon: Bug, page: 'workspace', tab: 'investigate' },
  { label: 'Read-Only Source Viewer', icon: Code2, page: 'workspace', tab: 'architecture' },
  { label: 'Polyglot AST Graph', icon: Layers, page: 'workspace', tab: 'architecture' },
  { label: 'Flagsmith Governance', icon: Flag, page: 'release', tab: null },
  { label: 'Security & Approvals', icon: ShieldCheck, page: 'about', tab: null },
];

const MOBILE_LINKS = [
  { id: 'landing', label: 'Home' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'release', label: 'Release Center' },
  { id: 'about', label: 'Architecture' },
  { id: 'feedback', label: 'Feedback' },
];

export default function Navbar({
  health,
  healthError,
  activePage,
  onNavigate,
  user = null,
  onLogin = null,
  onSignUp = null,
  onLogout = null,
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [productOpen, setProductOpen] = useState(false);
  const dropdownRef = useRef(null);
  const { showAuthActions, showAccountActions } = getNavbarAuthState(user);

  useEffect(() => {
    const handleOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setProductOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') {
        setProductOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('click', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('click', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const handleNav = (pageId, tabId = null) => {
    setMobileOpen(false);
    setProductOpen(false);
    onNavigate(pageId, tabId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAuthAction = (handler) => {
    setMobileOpen(false);
    setProductOpen(false);
    handler?.();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.09] bg-[#0e0a2f]/95 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        {/* Left: Brand + Primary Nav */}
        <div className="flex items-center gap-7 lg:gap-9">
          <button
            type="button"
            onClick={() => handleNav('landing')}
            className="flex shrink-0 items-center text-left transition hover:opacity-90 cursor-pointer"
          >
            <AevrynLogo size="md" />
          </button>

          <nav className="hidden items-center gap-6 text-[13px] font-medium text-indigo-100/80 lg:flex">
            {/* Mega-dropdown matching OpenReplay reference */}
            <div ref={dropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setProductOpen((v) => !v)}
                className={`inline-flex items-center gap-1 py-1 whitespace-nowrap transition cursor-pointer ${
                  productOpen ? 'text-white' : 'hover:text-white'
                }`}
                aria-expanded={productOpen}
              >
                Product
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${productOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {productOpen && (
                <div className="animate-fade-up fixed top-[64px] left-1/2 z-50 w-[760px] max-w-[94vw] -translate-x-1/2 overflow-hidden rounded-2xl border border-indigo-300/20 bg-[#140f40] shadow-[0_30px_80px_-20px_rgba(4,2,20,0.9)]">
                  <div className="grid grid-cols-12">
                    {/* Core Pillars Column */}
                    <div className="col-span-5 border-r border-white/[0.08] bg-[#100c34] p-5">
                      <div className="mb-3 font-mono text-[10px] font-semibold tracking-widest text-indigo-300/70 uppercase">
                        Core
                      </div>
                      <div className="space-y-2">
                        {CORE_MENU_ITEMS.map((item) => {
                          const Icon = item.icon;
                          return (
                            <button
                              key={item.title}
                              type="button"
                              onClick={() => handleNav(item.page, item.tab)}
                              className="group flex w-full items-start gap-3 rounded-xl p-2.5 text-left transition hover:bg-white/[0.06] cursor-pointer"
                            >
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-indigo-400/25 bg-indigo-500/15 text-indigo-300 group-hover:bg-[#394eff] group-hover:text-white">
                                <Icon className="h-4 w-4" />
                              </div>
                              <div>
                                <div className="text-xs font-semibold text-white">
                                  {item.title}
                                </div>
                                <p className="mt-0.5 text-[11px] leading-snug text-indigo-200/70">
                                  {item.desc}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Features Column */}
                    <div className="col-span-4 border-r border-white/[0.08] p-5">
                      <div className="mb-3 font-mono text-[10px] font-semibold tracking-widest text-indigo-300/70 uppercase">
                        Features
                      </div>
                      <div className="space-y-1">
                        {FEATURE_MENU_ITEMS.map((item) => {
                          const Icon = item.icon;
                          return (
                            <button
                              key={item.label}
                              type="button"
                              onClick={() => handleNav(item.page, item.tab)}
                              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-xs font-medium text-indigo-100/85 transition hover:bg-white/[0.06] hover:text-white cursor-pointer"
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                              <span>{item.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Quick Platform Column */}
                    <div className="col-span-3 p-5">
                      <div className="mb-3 font-mono text-[10px] font-semibold tracking-widest text-indigo-300/70 uppercase">
                        Platform
                      </div>
                      <div className="space-y-1.5 text-xs">
                        <button
                          type="button"
                          onClick={() => handleNav('workspace')}
                          className="block w-full rounded-lg px-2 py-1.5 text-left text-indigo-100/85 transition hover:bg-white/[0.06] hover:text-white cursor-pointer"
                        >
                          GitHub Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => handleNav('release')}
                          className="block w-full rounded-lg px-2 py-1.5 text-left text-indigo-100/85 transition hover:bg-white/[0.06] hover:text-white cursor-pointer"
                        >
                          Release Center
                        </button>
                        <button
                          type="button"
                          onClick={() => handleNav('about')}
                          className="block w-full rounded-lg px-2 py-1.5 text-left text-indigo-100/85 transition hover:bg-white/[0.06] hover:text-white cursor-pointer"
                        >
                          System Architecture
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleNav('workspace')}
              className={`relative whitespace-nowrap py-1 transition cursor-pointer ${
                activePage === 'workspace' ? 'text-white' : 'hover:text-white'
              }`}
            >
              Workspace
              {activePage === 'workspace' && (
                <span className="absolute right-0 -bottom-1 left-0 h-0.5 rounded-full bg-[#60a5fa]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleNav('release')}
              className={`relative whitespace-nowrap py-1 transition cursor-pointer ${
                activePage === 'release' ? 'text-white' : 'hover:text-white'
              }`}
            >
              Release Center
              {activePage === 'release' && (
                <span className="absolute right-0 -bottom-1 left-0 h-0.5 rounded-full bg-[#60a5fa]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleNav('about')}
              className={`relative whitespace-nowrap py-1 transition cursor-pointer ${
                activePage === 'about' ? 'text-white' : 'hover:text-white'
              }`}
            >
              Architecture
              {activePage === 'about' && (
                <span className="absolute right-0 -bottom-1 left-0 h-0.5 rounded-full bg-[#60a5fa]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleNav('feedback')}
              className={`relative whitespace-nowrap py-1 transition cursor-pointer ${
                activePage === 'feedback' ? 'text-white' : 'hover:text-white'
              }`}
            >
              Feedback
              {activePage === 'feedback' && (
                <span className="absolute right-0 -bottom-1 left-0 h-0.5 rounded-full bg-[#60a5fa]" />
              )}
            </button>
          </nav>
        </div>

        {/* Right: Outline Action + Primary Blue CTA + Auth */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleNav('workspace')}
            className="hidden whitespace-nowrap items-center gap-1.5 rounded-full border border-white/25 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-white transition hover:border-white/50 hover:bg-white/[0.08] sm:inline-flex cursor-pointer"
          >
            Start Analysis
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
          </button>

          {showAuthActions && onSignUp && (
            <button
              type="button"
              onClick={() => handleAuthAction(onSignUp)}
              className="aevryn-btn-blue hidden whitespace-nowrap items-center rounded-full px-4 py-1.5 text-xs font-semibold text-white transition sm:inline-flex cursor-pointer"
            >
              Sign up
            </button>
          )}

          {showAuthActions && onLogin && (
            <button
              type="button"
              onClick={() => handleAuthAction(onLogin)}
              className="hidden whitespace-nowrap items-center rounded-full px-2.5 py-1.5 text-xs font-medium text-indigo-100 transition hover:text-white sm:inline-flex cursor-pointer"
            >
              Log in
            </button>
          )}

          {showAccountActions && (
            <div
              title={`Signed in as ${user.email}`}
              className="hidden max-w-[165px] items-center gap-1.5 rounded-full border border-indigo-300/25 bg-indigo-500/15 px-3 py-1.5 font-mono text-[11px] text-white xl:flex"
            >
              <User className="h-3 w-3 shrink-0 text-indigo-300" />
              <span className="truncate">{user.email}</span>
            </div>
          )}

          {showAccountActions && onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title={`Signed in as ${user.email}`}
              className="hidden whitespace-nowrap items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-white transition hover:border-white/40 sm:inline-flex cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span>Logout</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="rounded-lg border border-white/15 p-2 text-indigo-100 lg:hidden cursor-pointer"
            aria-label="Toggle Menu"
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Nav Drawer */}
      {mobileOpen && (
        <div className="border-t border-white/[0.08] bg-[#100c35] px-4 py-4 sm:px-6 lg:hidden">
          <div className="flex flex-col gap-2">
            {MOBILE_LINKS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`rounded-lg px-2 py-2 text-left text-sm font-medium cursor-pointer ${
                  activePage === item.id ? 'bg-white/[0.08] text-white' : 'text-indigo-100/80'
                }`}
              >
                {item.label}
              </button>
            ))}

            <div className="mt-2 flex flex-col gap-2 border-t border-white/[0.1] pt-3">
              {showAuthActions && onLogin && (
                <button
                  type="button"
                  onClick={() => handleAuthAction(onLogin)}
                  className="w-full rounded-full border border-white/25 bg-white/[0.04] px-4 py-2 text-center text-xs font-medium text-white sm:hidden cursor-pointer"
                >
                  Log in
                </button>
              )}

              {showAuthActions && onSignUp && (
                <button
                  type="button"
                  onClick={() => handleAuthAction(onSignUp)}
                  className="aevryn-btn-blue w-full rounded-full px-4 py-2 text-center text-xs font-semibold text-white sm:hidden cursor-pointer"
                >
                  Sign up
                </button>
              )}

              <button
                type="button"
                onClick={() => handleNav('workspace')}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-indigo-300/35 bg-indigo-500/15 px-4 py-2 text-xs font-semibold text-white sm:hidden cursor-pointer"
              >
                Start Analysis
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>

              {showAccountActions && (
                <div className="flex items-center gap-2 px-2 py-1 font-mono text-[11px] text-indigo-200 xl:hidden">
                  <User className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
                  <span className="truncate">{user.email}</span>
                </div>
              )}

              {showAccountActions && onLogout && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    onLogout();
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-white/20 bg-white/[0.05] px-4 py-2 text-xs font-medium text-white sm:hidden cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Logout</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
