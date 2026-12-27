import { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, KeyRound, Loader2, Lock, LogIn, UserPlus } from 'lucide-react';
import { loginAccount, registerAccount } from '../services/api';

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
  const [inviteCode, setInviteCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setMode(initialMode === 'register' ? 'register' : 'login');
    setErrorMsg('');
  }, [initialMode]);

  const isRegister = mode === 'register';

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

  return (
    <section className="mx-auto max-w-md px-6 py-16">
      <div className="rounded-2xl border border-white/[0.08] bg-black/50 p-6 backdrop-blur-md">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="mb-4 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 font-mono text-[11px] text-zinc-300 transition hover:border-white/25 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {cancelLabel}
          </button>
        )}
        <div className="flex items-center gap-3 border-b border-white/[0.07] pb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#B8F227]/35 bg-[#B8F227]/12 text-[#B8F227]">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-white">
              {isRegister ? 'Create Beta Account' : 'Sign in to RepoMind AI'}
            </h1>
            <p className="font-mono text-[11px] text-zinc-400">
              Your repositories and analyses stay isolated to your account
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 font-mono text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setErrorMsg('');
            }}
            className={`rounded-xl border px-3 py-2 transition cursor-pointer ${
              !isRegister
                ? 'border-[#B8F227]/50 bg-[#B8F227]/15 text-white'
                : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setErrorMsg('');
            }}
            className={`rounded-xl border px-3 py-2 transition cursor-pointer ${
              isRegister
                ? 'border-[#B8F227]/50 bg-[#B8F227]/15 text-white'
                : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white'
            }`}
          >
            Register
          </button>
        </div>

        {sessionNotice && (
          <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 font-mono text-[11px] text-amber-200">
            {sessionNotice}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 font-mono text-xs">
          <div>
            <label htmlFor="auth-email" className="mb-1 block text-[11px] text-zinc-400">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-white placeholder-zinc-500 outline-none focus:border-[#B8F227]/50"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1 block text-[11px] text-zinc-400">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={isRegister ? 'At least 8 characters' : 'Your password'}
              className="w-full rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-white placeholder-zinc-500 outline-none focus:border-[#B8F227]/50"
            />
          </div>

          {isRegister && inviteRequired && (
            <div>
              <label htmlFor="auth-invite" className="mb-1 flex items-center gap-1 text-[11px] text-zinc-400">
                <KeyRound className="h-3 w-3 text-[#B8F227]" />
                Beta Invite Code
              </label>
              <input
                id="auth-invite"
                type="password"
                autoComplete="off"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="Enter your beta invite code"
                className="w-full rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-white placeholder-zinc-500 outline-none focus:border-[#B8F227]/50"
              />
              <p className="mt-1 text-[10px] text-zinc-500">
                Grants beta access only. Email verification is not yet enabled in Beta v1.
              </p>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-[11px] text-rose-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#B8F227] px-4 py-2.5 font-semibold text-black transition hover:bg-[#c8fa48] disabled:opacity-50 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {isRegister ? 'Creating Account...' : 'Signing In...'}
              </>
            ) : isRegister ? (
              <>
                <UserPlus className="h-3.5 w-3.5" />
                Create Account
              </>
            ) : (
              <>
                <LogIn className="h-3.5 w-3.5" />
                Sign In
              </>
            )}
          </button>
        </form>

        <p className="mt-4 border-t border-white/[0.06] pt-3 text-center font-mono text-[10px] text-zinc-500">
          First time here? Register above, then ingest a GitHub URL or ZIP archive to explore its architecture.
        </p>
      </div>
    </section>
  );
}
