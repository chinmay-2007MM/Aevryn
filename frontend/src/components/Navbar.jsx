import { ArrowUpRight, Activity, LogOut, Menu, User, X } from 'lucide-react';
import { useState } from 'react';
import { getNavbarAuthState } from '../utils/authNav';
import AevrynLogo from './AevrynLogo';

const NAV_ITEMS = [
  { id: 'landing', label: 'Home' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'release', label: 'Release Center' },
  { id: 'about', label: 'Architecture' },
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
  const isOnline = health?.status === 'ok';
  const { showAuthActions, showAccountActions } = getNavbarAuthState(user);

  const handleNav = (pageId) => {
    setMobileOpen(false);
    onNavigate(pageId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAuthAction = (handler) => {
    setMobileOpen(false);
    handler?.();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-violet-300/[0.1] bg-[#06050e]/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <button
          type="button"
          onClick={() => handleNav('landing')}
          className="group flex shrink-0 items-center text-left transition hover:opacity-90 cursor-pointer"
        >
          <AevrynLogo size="md" />
        </button>

        {/* Center Nav Links */}
        <nav className="hidden items-center gap-5 text-xs font-medium tracking-wide text-zinc-400 lg:flex lg:gap-7">
          {NAV_ITEMS.map((item) => {
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`relative whitespace-nowrap py-1 transition cursor-pointer ${
                  active ? 'text-white' : 'hover:text-white'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute right-0 -bottom-1 left-0 h-0.5 rounded-full bg-gradient-to-r from-violet-400 to-sky-400" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Status + Auth + CTA */}
        <div className="flex shrink-0 items-center gap-2 lg:gap-2.5">
          <div
            className={`hidden items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 font-mono text-[11px] lg:flex ${
              isOnline
                ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300'
                : healthError
                  ? 'border-rose-400/25 bg-rose-500/10 text-rose-300'
                  : 'border-white/10 bg-white/[0.04] text-zinc-400'
            }`}
          >
            <Activity className="h-3 w-3 shrink-0" />
            <span>{isOnline ? 'API Live' : healthError ? 'Offline' : 'Syncing'}</span>
          </div>

          {showAuthActions && onLogin && (
            <button
              type="button"
              onClick={() => handleAuthAction(onLogin)}
              className="hidden whitespace-nowrap items-center rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-1.5 font-mono text-xs font-medium text-zinc-200 transition hover:border-white/30 hover:text-white sm:inline-flex cursor-pointer"
            >
              Log in
            </button>
          )}

          {showAuthActions && onSignUp && (
            <button
              type="button"
              onClick={() => handleAuthAction(onSignUp)}
              className="aevryn-btn-primary hidden whitespace-nowrap items-center rounded-full px-3.5 py-1.5 font-mono text-xs font-semibold text-white transition sm:inline-flex cursor-pointer"
            >
              Sign up
            </button>
          )}

          {showAccountActions && (
            <div
              title={`Signed in as ${user.email}`}
              className="hidden max-w-[170px] items-center gap-1.5 rounded-full border border-violet-300/20 bg-violet-500/[0.08] px-3 py-1.5 font-mono text-[11px] text-zinc-200 xl:flex"
            >
              <User className="h-3 w-3 shrink-0 text-violet-300" />
              <span className="truncate">{user.email}</span>
            </div>
          )}

          {showAccountActions && onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title={`Signed in as ${user.email}`}
              className="hidden whitespace-nowrap items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 font-mono text-[11px] text-zinc-300 transition hover:border-white/25 hover:text-white sm:inline-flex cursor-pointer"
            >
              <LogOut className="h-3 w-3 shrink-0" />
              <span>Logout</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleNav('workspace')}
            className={`hidden whitespace-nowrap items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-[11px] font-semibold transition sm:inline-flex cursor-pointer ${
              showAuthActions && onSignUp
                ? 'border border-violet-400/35 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'
                : 'aevryn-btn-primary text-white'
            }`}
          >
            START ANALYSIS
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="rounded-lg border border-white/10 p-2 text-zinc-300 lg:hidden cursor-pointer"
            aria-label="Toggle Menu"
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Nav Drawer */}
      {mobileOpen && (
        <div className="border-t border-violet-300/[0.1] bg-[#0a0819] px-4 py-4 sm:px-6 lg:hidden">
          <div className="flex flex-col gap-3">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`py-1.5 text-left font-mono text-xs cursor-pointer ${
                  activePage === item.id ? 'font-semibold text-violet-300' : 'text-zinc-300'
                }`}
              >
                {item.label}
              </button>
            ))}

            <div className="mt-1 flex flex-col gap-2 border-t border-white/[0.08] pt-3">
              {showAuthActions && onLogin && (
                <button
                  type="button"
                  onClick={() => handleAuthAction(onLogin)}
                  className="w-full rounded-full border border-white/15 bg-white/[0.04] px-4 py-2 text-center font-mono text-xs font-medium text-zinc-200 transition hover:border-white/30 hover:text-white sm:hidden cursor-pointer"
                >
                  Log in
                </button>
              )}

              {showAuthActions && onSignUp && (
                <button
                  type="button"
                  onClick={() => handleAuthAction(onSignUp)}
                  className="aevryn-btn-primary w-full rounded-full px-4 py-2 text-center font-mono text-xs font-semibold text-white transition sm:hidden cursor-pointer"
                >
                  Sign up
                </button>
              )}

              <button
                type="button"
                onClick={() => handleNav('workspace')}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-500/10 px-4 py-2 font-mono text-xs font-semibold text-violet-200 transition hover:bg-violet-500/20 sm:hidden cursor-pointer"
              >
                START ANALYSIS
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>

              {showAccountActions && (
                <div className="flex items-center gap-2 px-1 pt-1 font-mono text-[11px] text-zinc-400 xl:hidden">
                  <User className="h-3.5 w-3.5 shrink-0 text-violet-300" />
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
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-4 py-2 font-mono text-xs text-zinc-200 transition hover:border-white/25 hover:text-white sm:hidden cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Logout</span>
                </button>
              )}

              <div
                className={`mt-1 inline-flex w-fit items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] ${
                  isOnline
                    ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300'
                    : healthError
                      ? 'border-rose-400/25 bg-rose-500/10 text-rose-300'
                      : 'border-white/10 bg-white/[0.04] text-zinc-400'
                }`}
              >
                <Activity className="h-3 w-3" />
                <span>{isOnline ? 'API Live' : healthError ? 'Offline' : 'Syncing'}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
