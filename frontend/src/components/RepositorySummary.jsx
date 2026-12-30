import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Cpu,
  FileCode2,
  Files,
  FolderGit2,
  Layers,
  Loader2,
  ShieldAlert,
} from 'lucide-react';

const LANGUAGE_COLORS = {
  javascript: 'bg-amber-400',
  typescript: 'bg-[#394eff]',
  python: 'bg-emerald-500',
  toml: 'bg-rose-400',
  yaml: 'bg-indigo-400',
  json: 'bg-teal-500',
  html: 'bg-orange-400',
  css: 'bg-sky-400',
  scss: 'bg-pink-400',
  markdown: 'bg-violet-500',
};

const EXCLUSION_LABELS = {
  excludedDirectory: 'Excluded dirs',
  symlink: 'Symlinks',
  sensitiveFile: 'Sensitive files',
  binaryOrMedia: 'Binaries / media',
  unsupportedLanguage: 'Unsupported ext',
  oversizedFile: 'Oversized files',
};

export default function RepositorySummary({
  repository,
  analysis,
  analysisJob,
  isAnalyzing,
  analysisError,
  onRunAnalysis,
  onCancelAnalysis,
  onReset,
  isDeleting = false,
  deleteError = '',
  resetLabel = 'Ingest Another',
}) {
  if (!repository) {
    return null;
  }

  const languageEntries = Object.entries(repository.languages || {}).sort(
    ([, a], [, b]) => b - a
  );
  const totalSupported = repository.supportedFiles || 0;
  const profile = analysis?.profile || null;

  return (
    <section
      id="repo-summary"
      className="animate-fade-up mx-auto max-w-7xl px-6 pb-8"
    >
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs md:p-8">
        <div className="flex flex-col justify-between gap-5 border-b border-slate-200 pb-6 md:flex-row md:items-center">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-[#394eff]">
              {repository.source === 'github' ? (
                <FolderGit2 className="h-5 w-5" />
              ) : (
                <Archive className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-display text-2xl font-bold text-slate-950 md:text-3xl">
                  {repository.name}
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 uppercase">
                  <CheckCircle2 className="h-3 w-3" />
                  {repository.status}
                </span>
                <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 uppercase">
                  {repository.source}
                </span>
              </div>
              <p className="mt-1 font-mono text-xs text-slate-500">
                Session ID: <span className="text-slate-800">{repository.id}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isAnalyzing && onCancelAnalysis && (
              <button
                type="button"
                onClick={onCancelAnalysis}
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 font-mono text-xs font-medium text-rose-700 transition hover:bg-rose-100 cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              onClick={onRunAnalysis}
              disabled={isAnalyzing}
              className="aevryn-btn-blue inline-flex items-center gap-2 rounded-xl px-4 py-2 font-mono text-xs font-semibold text-white transition disabled:opacity-60 cursor-pointer"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Analyzing...
                </>
              ) : (
                <>
                  <Cpu className="h-3.5 w-3.5" />
                  {analysis ? 'Re-Run Analysis' : 'Build Knowledge Graph'}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onReset}
              disabled={isDeleting}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 font-mono text-xs font-medium text-slate-700 transition hover:border-slate-500 hover:text-slate-950 disabled:opacity-60 cursor-pointer"
            >
              {isDeleting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Deleting...
                </>
              ) : (
                resetLabel
              )}
            </button>
          </div>
        </div>

        {(isAnalyzing || (analysisJob && analysisJob.status !== 'idle' && analysisJob.status !== 'completed')) && (
          <div className="mt-5 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <div className="flex items-center gap-2 text-[#394eff] font-semibold">
                {isAnalyzing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span className="uppercase">{analysisJob?.status || 'running'}</span>
                {analysisJob?.phase && (
                  <span className="font-normal text-slate-600">· {analysisJob.phase}</span>
                )}
              </div>
              <div className="text-slate-600">
                {analysisJob?.analyzedFiles || 0} / {analysisJob?.totalCodeFiles || 0} code files
                {analysisJob?.pendingFiles > 0 ? ` (${analysisJob.pendingFiles} pending)` : ''}
                {analysisJob?.failedFiles > 0 ? ` · ${analysisJob.failedFiles} failed` : ''}
              </div>
            </div>
            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-indigo-100">
              <div
                className={`h-full transition-all duration-300 ${
                  analysisJob?.status === 'failed'
                    ? 'bg-rose-500'
                    : analysisJob?.status === 'partial'
                      ? 'bg-amber-500'
                      : 'bg-[#394eff]'
                }`}
                style={{
                  width: `${
                    analysisJob?.totalCodeFiles > 0
                      ? Math.min(
                          100,
                          Math.round(
                            ((analysisJob.analyzedFiles || 0) / analysisJob.totalCodeFiles) * 100
                          )
                        )
                      : isAnalyzing
                        ? 15
                        : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {deleteError && (
          <div className="mt-5 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{deleteError}</span>
          </div>
        )}

        {analysisError && (
          <div className="mt-5 flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{analysisError}</span>
          </div>
        )}

        {/* Real File Metrics (shown when discovery metadata is present; avoids fabricated 0s on saved-repo switch) */}
        {typeof repository.totalFiles === 'number' && (
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="font-mono text-[11px] font-semibold tracking-wider uppercase">Total Files</span>
                <Files className="h-4 w-4 text-slate-400" />
              </div>
              <div className="mt-2 font-display text-3xl font-bold text-slate-950">
                {repository.totalFiles}
              </div>
              <p className="mt-1 text-xs text-slate-500">Discovered outside ignored trees</p>
            </div>

            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5">
              <div className="flex items-center justify-between text-[#394eff]">
                <span className="font-mono text-[11px] font-semibold tracking-wider uppercase">
                  Supported Source
                </span>
                <FileCode2 className="h-4 w-4" />
              </div>
              <div className="mt-2 font-display text-3xl font-bold text-slate-950">
                {repository.supportedFiles ?? '—'}
              </div>
              <p className="mt-1 text-xs text-slate-600">Ready for AST &amp; graph analysis</p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
              <div className="flex items-center justify-between text-slate-500">
                <span className="font-mono text-[11px] font-semibold tracking-wider uppercase">Excluded</span>
                <ShieldAlert className="h-4 w-4 text-slate-400" />
              </div>
              <div className="mt-2 font-display text-3xl font-bold text-slate-950">
                {repository.excludedFiles ?? '—'}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Secrets, binaries, builds &amp; oversized
              </p>
            </div>
          </div>
        )}

        {/* Excluded File Breakdown */}
        {repository.excludedBreakdown && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-[11px]">
            <span className="font-semibold text-slate-500 uppercase">Excluded breakdown:</span>
            {Object.entries(repository.excludedBreakdown)
              .filter(([, count]) => count > 0)
              .map(([key, count]) => (
                <span
                  key={key}
                  className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-slate-600"
                >
                  {EXCLUSION_LABELS[key] || key}: <span className="font-semibold text-slate-900">{count}</span>
                </span>
              ))}
            {Array.isArray(repository.unsupportedExtensions) &&
              repository.unsupportedExtensions.length > 0 && (
                <span className="ml-auto text-slate-500">
                  Top unsupported:{' '}
                  {repository.unsupportedExtensions
                    .slice(0, 5)
                    .map((item) => `${item.extension || '(none)'} (${item.count})`)
                    .join(', ')}
                </span>
              )}
          </div>
        )}

        {/* AST Analysis Metrics Strip */}
        {analysis && (
          <div className="mt-6">
            {analysis.status === 'partial' && (
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 font-mono text-[10px] font-semibold text-amber-800 uppercase">
                <AlertCircle className="h-3 w-3" />
                Partial graph ({analysis.failedFilesCount || 0} file(s) failed to parse)
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: 'Analyzed Files', value: analysis.analyzedFiles },
                { label: 'Functions', value: analysis.functions },
                { label: 'Classes', value: analysis.classes },
                { label: 'Components', value: analysis.components },
                { label: 'API Routes', value: analysis.routes },
                { label: 'Dependencies', value: analysis.dependencies },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3"
                >
                  <div className="font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                    {stat.label}
                  </div>
                  <div className="mt-1 font-display text-xl font-bold text-slate-950">
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Repository Profile */}
        {profile && (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/60 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold tracking-wide text-slate-950 uppercase">
                Repository Profile
              </h3>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                {profile.primaryLanguage && (
                  <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-semibold text-[#394eff] uppercase">
                    Detected: {profile.primaryLanguage}
                  </span>
                )}
                {profile.workspace?.isMonorepo && (
                  <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 font-semibold text-violet-700 uppercase">
                    Monorepo ({profile.workspace.type || 'workspace'})
                  </span>
                )}
                {profile.packageManagers?.length > 0 && (
                  <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-slate-700 uppercase">
                    {profile.packageManagers.join(', ')}
                  </span>
                )}
              </div>
            </div>

            {(profile.description || profile.readme?.summary) && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-700">
                <div className="mb-1 font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  Documented Purpose ({profile.description ? 'package.json' : profile.readme?.path})
                </div>
                <p className="leading-relaxed">
                  {profile.description || profile.readme?.summary}
                </p>
              </div>
            )}

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  Detected Frameworks &amp; Tooling
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-[11px]">
                  {profile.frameworks?.map((fw) => (
                    <span
                      key={fw.name}
                      className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-medium text-[#394eff]"
                    >
                      {fw.name}
                    </span>
                  ))}
                  {profile.tooling?.slice(0, 8).map((tl) => (
                    <span
                      key={tl.name}
                      className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-slate-700"
                    >
                      {tl.name}
                    </span>
                  ))}
                  {!profile.frameworks?.length && !profile.tooling?.length && (
                    <span className="text-slate-400">None detected from manifests</span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                  Entry Points ({profile.entryPoints?.length || 0})
                </div>
                {profile.entryPoints?.length > 0 ? (
                  <ul className="mt-2.5 space-y-1.5 font-mono text-[11px]">
                    {profile.entryPoints.slice(0, 6).map((ep) => (
                      <li key={ep.path} className="flex items-center justify-between gap-2">
                        <span className="truncate text-slate-800">{ep.path}</span>
                        <span className="shrink-0 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 uppercase">
                          {ep.confidence}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2.5 font-mono text-[11px] text-slate-400">
                    No entry points detected.
                  </p>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {profile.scripts?.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                    Available Scripts ({profile.scripts.length})
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-[11px]">
                    {profile.scripts.slice(0, 10).map((s, idx) => (
                      <span
                        key={`${s.manifestPath}:${s.name}:${idx}`}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700"
                        title={s.command}
                      >
                        {s.packageDir !== '.' ? `${s.packageDir}: ` : ''}
                        {s.name}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(profile.applications?.length > 0 || profile.packages?.length > 0) && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="font-mono text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                    Applications &amp; Packages (
                    {(profile.applications?.length || 0) + (profile.packages?.length || 0)})
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-[11px]">
                    {[...(profile.applications || []), ...(profile.packages || [])]
                      .slice(0, 8)
                      .map((pkg) => (
                        <span
                          key={pkg.manifestPath}
                          className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-sky-800"
                        >
                          {pkg.path}
                        </span>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {Array.isArray(profile.warnings) && profile.warnings.length > 0 && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 font-mono text-[11px] text-amber-800">
                <div className="text-[10px] font-semibold tracking-wider text-amber-700 uppercase">
                  Profile Warnings ({profile.warnings.length})
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  {profile.warnings
                    .filter((w) => typeof w === 'string' && w.trim())
                    .slice(0, 6)
                    .map((w, idx) => (
                      <li key={idx} className="break-words">
                        {w}
                      </li>
                    ))}
                </ul>
                {profile.warnings.length > 6 && (
                  <p className="mt-1 text-[10px] text-amber-700">
                    +{profile.warnings.length - 6} more warning(s)
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Language Distribution (hidden when switching to a saved repo without discovery counts) */}
        {(languageEntries.length > 0 || typeof repository.totalFiles === 'number') && (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50/60 p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#394eff]" />
              <h3 className="font-display text-sm font-bold tracking-wide text-slate-950 uppercase">
                Language Distribution
              </h3>
            </div>
            <span className="font-mono text-xs text-slate-500">
              {languageEntries.length} detected
            </span>
          </div>

          {languageEntries.length > 0 ? (
            <>
              <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                {languageEntries.map(([lang, count]) => {
                  const pct = totalSupported > 0 ? (count / totalSupported) * 100 : 0;
                  const barColor = LANGUAGE_COLORS[lang] || 'bg-slate-400';
                  return (
                    <div
                      key={lang}
                      style={{ width: `${pct}%` }}
                      className={`${barColor} transition-all duration-500`}
                      title={`${lang}: ${count} files (${pct.toFixed(1)}%)`}
                    />
                  );
                })}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {languageEntries.map(([lang, count]) => {
                  const pct = totalSupported > 0 ? ((count / totalSupported) * 100).toFixed(1) : '0';
                  const dotColor = LANGUAGE_COLORS[lang] || 'bg-slate-400';
                  return (
                    <div
                      key={lang}
                      className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 font-mono text-xs text-slate-700"
                    >
                      <span className={`h-2 w-2 rounded-full ${dotColor}`} />
                      <span className="capitalize font-medium text-slate-900">{lang}</span>
                      <span className="text-slate-500">
                        {count} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="mt-4 text-sm text-slate-500">
              No supported source files were found in this repository.
            </p>
          )}
        </div>
        )}
      </div>
    </section>
  );
}
