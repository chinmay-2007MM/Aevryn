import { ArrowUpRight, Activity, LogOut, Menu, User, X } from 'lucide-react';
import { useState } from 'react';
import { getNavbarAuthState } from '../utils/authNav';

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
    <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#050507]/75 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <button
          type="button"
          onClick={() => handleNav('landing')}
          className="group flex shrink-0 items-center gap-2.5 text-left cursor-pointer"
        >
          <span className="font-display text-xl font-bold tracking-tight text-[#B8F227] transition group-hover:opacity-90">
            REPOMIND
          </span>
          <span className="rounded border border-[#B8F227]/30 bg-[#B8F227]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#B8F227]">
            AI
          </span>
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
                  <span className="absolute right-0 -bottom-1 left-0 h-0.5 rounded-full bg-[#B8F227]" />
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
              className="hidden whitespace-nowrap items-center rounded-full bg-[#B8F227] px-3.5 py-1.5 font-mono text-xs font-semibold text-black transition hover:bg-[#c8fa48] sm:inline-flex cursor-pointer"
            >
              Sign up
            </button>
          )}

          {showAccountActions && (
            <div
              title={`Signed in as ${user.email}`}
              className="hidden max-w-[170px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 font-mono text-[11px] text-zinc-300 xl:flex"
            >
              <User className="h-3 w-3 shrink-0 text-[#B8F227]" />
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
                ? 'border border-[#B8F227]/35 bg-[#B8F227]/10 text-[#B8F227] hover:bg-[#B8F227]/20'
                : 'bg-[#B8F227] text-black hover:bg-[#c8fa48]'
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
        <div className="border-t border-white/[0.08] bg-[#090a0d] px-4 py-4 sm:px-6 lg:hidden">
          <div className="flex flex-col gap-3">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`py-1.5 text-left font-mono text-xs cursor-pointer ${
                  activePage === item.id ? 'font-semibold text-[#B8F227]' : 'text-zinc-300'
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
                  className="w-full rounded-full bg-[#B8F227] px-4 py-2 text-center font-mono text-xs font-semibold text-black transition hover:bg-[#c8fa48] sm:hidden cursor-pointer"
                >
                  Sign up
                </button>
              )}

              <button
                type="button"
                onClick={() => handleNav('workspace')}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-[#B8F227]/35 bg-[#B8F227]/10 px-4 py-2 font-mono text-xs font-semibold text-[#B8F227] transition hover:bg-[#B8F227]/20 sm:hidden cursor-pointer"
              >
                START ANALYSIS
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>

              {showAccountActions && (
                <div className="flex items-center gap-2 px-1 pt-1 font-mono text-[11px] text-zinc-400 xl:hidden">
                  <User className="h-3.5 w-3.5 shrink-0 text-[#B8F227]" />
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
