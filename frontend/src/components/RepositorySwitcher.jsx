import { CheckCircle2, Clock, FolderGit2, Loader2, RefreshCw, AlertCircle, Archive } from 'lucide-react';

function formatRelativeTime(iso) {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '—';
  const date = new Date(ms);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function RepositorySwitcher({
  repositories = [],
  activeRepositoryId = null,
  loading = false,
  error = '',
  onSelectRepository,
  onRefresh,
}) {
  return (
    <section
      id="user-repositories"
      className="mx-auto max-w-5xl px-6 pb-8"
      aria-label="Your repositories"
    >
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-950">
              Your Repositories
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
              Switch between your active ingested repositories without re-ingesting
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 font-mono text-[11px] font-medium text-slate-700 transition hover:border-slate-500 hover:text-slate-950 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {error && (
          <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {loading && repositories.length === 0 ? (
          <div className="mt-4 flex items-center gap-2 font-mono text-xs text-slate-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#394eff]" />
            Loading your repositories...
          </div>
        ) : repositories.length === 0 ? (
          <p className="mt-4 font-mono text-xs text-slate-500">
            No active repositories yet. Ingest a public GitHub URL or ZIP archive above to get started.
          </p>
        ) : (
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {repositories.map((repo) => {
              const isActive = repo.id === activeRepositoryId;
              const isZip = repo.source === 'zip';
              return (
                <button
                  key={repo.id}
                  type="button"
                  onClick={() => onSelectRepository(repo)}
                  aria-pressed={isActive}
                  className={`flex items-start justify-between gap-3 rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                    isActive
                      ? 'border-[#394eff] bg-indigo-50/70 shadow-xs'
                      : 'border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/30'
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                        isActive
                          ? 'border-indigo-300 bg-[#394eff] text-white'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {isZip ? <Archive className="h-4 w-4" /> : <FolderGit2 className="h-4 w-4" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-display text-sm font-bold text-slate-950">
                          {repo.name}
                        </span>
                        <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[9px] font-medium text-slate-600 uppercase">
                          {repo.source}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          {repo.analyzed ? (
                            <>
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              <span className="text-emerald-700">Analyzed</span>
                            </>
                          ) : (
                            <>
                              <Clock className="h-3 w-3 text-amber-600" />
                              <span className="text-amber-700">{repo.status || 'Pending'}</span>
                            </>
                          )}
                        </span>
                        <span>Updated {formatRelativeTime(repo.lastActivityAt || repo.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                  {isActive && (
                    <span className="shrink-0 rounded-full bg-[#394eff] px-2 py-0.5 font-mono text-[9px] font-semibold text-white uppercase">
                      Active
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
