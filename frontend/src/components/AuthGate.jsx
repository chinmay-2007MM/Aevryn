import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  FileSearch,
  KeyRound,
  Layers,
  Loader2,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { loginAccount, registerAccount } from '../services/api';
import AevrynLogo from './AevrynLogo';

function AuthIllustration() {
  return (
    <svg
      viewBox="0 0 260 150"
      className="h-32 w-56 select-none opacity-95"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Subtle floating cosmic dots */}
      <circle cx="28" cy="24" r="2" fill="#818cf8" opacity="0.65" />
      <circle cx="88" cy="14" r="1.5" fill="#c084fc" opacity="0.55" />
      <circle cx="152" cy="28" r="2" fill="#38bdf8" opacity="0.5" />
      <circle cx="16" cy="64" r="1.2" fill="#e2e8f0" opacity="0.45" />
      <path d="M120 42L122 46L126 48L122 50L120 54L118 50L114 48L118 46L120 42Z" fill="#a78bfa" opacity="0.7" />

      {/* Left stack of code modules */}
      <rect x="20" y="132" width="44" height="10" rx="2" fill="#e2e8f0" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="16" y="122" width="46" height="10" rx="2" fill="#cbd5e1" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="22" y="112" width="42" height="10" rx="2" fill="#e2e8f0" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="18" y="102" width="45" height="10" rx="2" fill="#cbd5e1" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="24" y="92" width="40" height="10" rx="2" fill="#f1f5f9" stroke="#0b0d10" strokeWidth="1.5" />
      {/* Tiny cube node head */}
      <rect x="30" y="68" width="26" height="24" rx="5" fill="#e2e8f0" stroke="#0b0d10" strokeWidth="1.6" />
      <circle cx="38" cy="79" r="2" fill="#0f172a" />
      <circle cx="48" cy="79" r="2" fill="#0f172a" />
      <path d="M39 85H47" stroke="#0f172a" strokeWidth="1.6" strokeLinecap="round" />

      {/* Middle short stack */}
      <rect x="92" y="132" width="38" height="10" rx="2" fill="#cbd5e1" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="96" y="122" width="36" height="10" rx="2" fill="#e2e8f0" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="90" y="112" width="40" height="10" rx="2" fill="#f1f5f9" stroke="#0b0d10" strokeWidth="1.5" />
      {/* Sphere node head */}
      <circle cx="111" cy="96" r="14" fill="#ddd6fe" stroke="#0b0d10" strokeWidth="1.6" />
      <circle cx="106" cy="94" r="1.8" fill="#1e1b4b" />
      <circle cx="116" cy="94" r="1.8" fill="#1e1b4b" />
      <path d="M107 100C109 102 113 102 115 100" stroke="#1e1b4b" strokeWidth="1.5" strokeLinecap="round" />

      {/* Right tall stack */}
      <rect x="160" y="132" width="52" height="10" rx="2" fill="#cbd5e1" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="164" y="122" width="48" height="10" rx="2" fill="#e2e8f0" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="158" y="112" width="52" height="10" rx="2" fill="#f1f5f9" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="162" y="102" width="48" height="10" rx="2" fill="#cbd5e1" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="160" y="92" width="50" height="10" rx="2" fill="#e2e8f0" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="166" y="82" width="44" height="10" rx="2" fill="#cbd5e1" stroke="#0b0d10" strokeWidth="1.5" />
      <rect x="162" y="72" width="48" height="10" rx="2" fill="#f1f5f9" stroke="#0b0d10" strokeWidth="1.5" />
      {/* Prism node cap */}
      <path d="M186 38L206 72H166L186 38Z" fill="#e2e8f0" stroke="#0b0d10" strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="181" cy="59" r="1.8" fill="#0f172a" />
      <circle cx="191" cy="59" r="1.8" fill="#0f172a" />
      <path d="M183 64H189" stroke="#0f172a" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const VALUE_POINTS = [
  {
    icon: Layers,
    text: 'Explore every repository with an interactive system map, AST graph, and line-level source viewer.',
  },
  {
    icon: FileSearch,
    text: 'Trace multi-hop flows and investigate JS/TS or Python bugs with evidence-grounded AI answers.',
  },
  {
    icon: ShieldCheck,
    text: 'Predict change impact before editing and ship safely with approved Flagsmith releases.',
  },
];

export default function AuthGate({
  initialMode = 'login',
  inviteRequired = false,
  onAuthenticated,
  onCancel = null,
  cancelLabel = 'Back to Workspace',
  sessionNotice = '',
}) {
  const [mode, setMode] = useState(initialMode === 'register' ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setMode(initialMode === 'register' ? 'register' : 'login');
    setErrorMsg('');
  }, [initialMode]);

  const isRegister = mode === 'register';

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setErrorMsg('');
  };

  const passwordChecks = [
    { label: 'At least 8 characters', met: password.length >= 8 },
    { label: 'An uppercase letter', met: /[A-Z]/.test(password) },
    { label: 'A lowercase letter', met: /[a-z]/.test(password) },
    { label: 'A digit', met: /\d/.test(password) },
    { label: 'A symbol', met: /[^A-Za-z0-9]/.test(password) },
  ];

  const isFormFilled =
    email.trim().length > 0 &&
    password.length > 0 &&
    (!isRegister || !inviteRequired || inviteCode.trim().length > 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!email.trim() || !password) {
      setErrorMsg('Please enter your email and password.');
      return;
    }
    if (isRegister && password.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }
    if (isRegister && inviteRequired && !inviteCode.trim()) {
      setErrorMsg('A beta invite code is required to register.');
      return;
    }

    setLoading(true);
    try {
      const res = isRegister
        ? await registerAccount({
            email: email.trim(),
            password,
            ...(inviteRequired ? { inviteCode: inviteCode.trim() } : {}),
          })
        : await loginAccount({ email: email.trim(), password });
      if (res?.user) {
        setPassword('');
        setInviteCode('');
        onAuthenticated?.(res.user);
      } else {
        setErrorMsg('Authentication succeeded but no user profile was returned.');
      }
    } catch (err) {
      setErrorMsg(
        err?.response?.data?.error || err?.message || 'Authentication failed. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  const renderFormCard = () => (
    <div className="w-full max-w-[420px] rounded-2xl border border-[#242830] bg-[#111418] p-7 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.9)]">
      <div>
        <h1 className="font-display text-[22px] font-semibold tracking-tight text-white">
          {isRegister ? 'Create your account' : 'Sign in'}
        </h1>
        <p className="mt-1 text-[13px] leading-relaxed text-zinc-400">
          {isRegister
            ? 'Your repositories and analyses stay isolated to your account.'
            : 'Welcome back.'}
        </p>
      </div>

      {sessionNotice && (
        <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
          {sessionNotice}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {/* Email */}
        <div>
          <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium text-zinc-200">
            Email
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={isRegister ? 'e.g. email@yourcompany.com' : 'e.g. john@example.com'}
              className="w-full rounded-lg border border-[#2a2f38] bg-[#0b0d10] py-2.5 pr-3.5 pl-10 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-indigo-400/80 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
        </div>

        {/* Password */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-200">
              Password
            </label>
          </div>
          <div className="relative">
            <KeyRound className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              id="auth-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isRegister ? 'Min 8 characters' : 'Password'}
              className="w-full rounded-lg border border-[#2a2f38] bg-[#0b0d10] py-2.5 pr-10 pl-10 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-indigo-400/80 focus:ring-2 focus:ring-indigo-500/20"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute top-1/2 right-3 -translate-y-1/2 text-zinc-500 transition hover:text-zinc-300 cursor-pointer"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>

          {/* Live visual password guidance on registration (matches reference layout; only >=8 chars enforced) */}
          {isRegister && (
            <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
              {passwordChecks.map((check) => (
                <div
                  key={check.label}
                  className={`flex items-center gap-1.5 text-[11px] transition ${
                    check.met ? 'text-emerald-400' : 'text-zinc-500'
                  }`}
                >
                  <span
                    className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                      check.met
                        ? 'border-emerald-400/70 bg-emerald-500/15'
                        : 'border-zinc-700 bg-transparent'
                    }`}
                  >
                    {check.met && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <span>{check.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Optional Beta Invite Code (preserved only when backend requires it) */}
        {isRegister && inviteRequired && (
          <div>
            <label
              htmlFor="auth-invite"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-200"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
              Beta Invite Code
            </label>
            <input
              id="auth-invite"
              type="password"
              autoComplete="off"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Enter your beta invite code"
              className="w-full rounded-lg border border-[#2a2f38] bg-[#0b0d10] px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-indigo-400/80 focus:ring-2 focus:ring-indigo-500/20"
            />
            <p className="mt-1.5 text-[11px] text-zinc-500">
              Grants beta access only. Email verification is not yet enabled in Beta v1.
            </p>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className={`inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition disabled:opacity-60 cursor-pointer ${
            isFormFilled
              ? 'bg-white text-zinc-950 hover:bg-zinc-200'
              : 'bg-[#7d8186] text-[#111418] hover:bg-[#9aa0a6]'
          }`}
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {isRegister ? 'Creating account...' : 'Signing in...'}
            </>
          ) : isRegister ? (
            'Create account'
          ) : (
            'Sign in'
          )}
        </button>
      </form>

      {isRegister && (
        <p className="mt-4 text-center text-[11px] leading-relaxed text-zinc-500">
          By creating an account, you understand code excerpts are analyzed statically and never
          executed.
        </p>
      )}
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#07090b] text-zinc-100">
      {/* Minimal Top Bar matching OpenReplay reference */}
      <header className="flex w-full items-center justify-between gap-4 px-6 py-5 sm:px-8">
        <div className="flex items-center gap-4">
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="flex items-center transition hover:opacity-90 cursor-pointer"
              aria-label="Return to Aevryn"
            >
              <AevrynLogo size="md" />
            </button>
          ) : (
            <AevrynLogo size="md" />
          )}
        </div>

        <div className="flex items-center gap-3 text-xs">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="hidden items-center gap-1.5 rounded-md px-2.5 py-1.5 text-zinc-400 transition hover:text-white sm:inline-flex cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {cancelLabel}
            </button>
          )}

          <span className="hidden text-zinc-400 sm:inline">
            {isRegister ? 'Already have an account?' : 'New here?'}
          </span>
          <button
            type="button"
            onClick={() => switchMode(isRegister ? 'login' : 'register')}
            className="rounded-md border border-[#2a2f38] bg-[#14171c] px-3.5 py-1.5 font-medium text-zinc-100 transition hover:border-zinc-500 hover:bg-[#1b1f26] cursor-pointer"
          >
            {isRegister ? 'Sign in' : 'Create account'}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-10">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="mb-6 inline-flex items-center gap-1.5 self-start rounded-md border border-[#242830] bg-[#111418] px-3 py-1.5 text-xs text-zinc-300 transition hover:text-white sm:hidden cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {cancelLabel}
          </button>
        )}

        {isRegister ? (
          <div className="mx-auto grid w-full max-w-5xl items-center gap-12 lg:grid-cols-12">
            {/* Left Marketing Column matching OpenReplay Create Account */}
            <div className="relative flex flex-col justify-between lg:col-span-6 lg:min-h-[470px]">
              <div>
                <h2 className="font-display text-3xl leading-[1.15] font-semibold tracking-tight text-white sm:text-4xl">
                  Understand any codebase,
                  <br />
                  ship safely for free.
                </h2>

                <ul className="mt-8 space-y-5">
                  {VALUE_POINTS.map((point) => {
                    const Icon = point.icon;
                    return (
                      <li key={point.text} className="flex items-start gap-3.5">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#2a2f38] bg-[#111418] text-zinc-200">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="max-w-sm text-sm leading-relaxed text-zinc-300">
                          {point.text}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                <p className="mt-8 text-xs text-zinc-500">
                  No card needed. Public GitHub preview works even before creating an account.
                </p>
              </div>

              <div className="mt-10 hidden lg:block">
                <AuthIllustration />
              </div>
            </div>

            {/* Right Form Card */}
            <div className="flex justify-center lg:col-span-6 lg:justify-end">
              {renderFormCard()}
            </div>
          </div>
        ) : (
          <div className="flex w-full justify-center">{renderFormCard()}</div>
        )}
      </main>

      {/* Minimal Bottom Bar matching OpenReplay reference */}
      <footer className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 text-[11px] text-zinc-500 sm:px-8">
        <span>© {new Date().getFullYear()} Aevryn. All rights reserved.</span>
        <span className="font-mono text-[10px] text-zinc-500">
          Know · Explore · Master
        </span>
      </footer>
    </div>
  );
}
