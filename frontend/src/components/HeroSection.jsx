import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  FileArchive,
  GitBranch,
  Loader2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { ingestGithubRepository, ingestZipRepository } from '../services/api';

const MAX_ZIP_SIZE_MB = 50;
const MAX_ZIP_SIZE_BYTES = MAX_ZIP_SIZE_MB * 1024 * 1024;

function formatFileSize(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function buildOversizeZipMessage(bytes) {
  return `The selected ZIP file (${formatFileSize(bytes)}) exceeds the maximum allowed size of ${MAX_ZIP_SIZE_MB} MB. Please remove large build artifacts (such as node_modules or dist) and try again.`;
}

export default function HeroSection({
  health,
  healthError,
  onRefreshHealth,
  onRepositoryIngested,
  isAnonymousPreview = false,
  onRequireAuth = null,
}) {
  const [mode, setMode] = useState('github');
  const [repoUrl, setRepoUrl] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const fileInputRef = useRef(null);

  const extractApiError = (err, fallback) =>
    err?.response?.data?.error || err?.message || fallback;

  const handleGithubSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!repoUrl.trim()) {
      setErrorMsg('Please enter a public GitHub repository URL.');
      return;
    }

    setIsLoading(true);
    try {
      const data = await ingestGithubRepository(repoUrl.trim());
      onRepositoryIngested(data.repository);
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Failed to ingest GitHub repository.'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleZipSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!selectedFile) {
      setErrorMsg('Please select a .zip repository archive first.');
      return;
    }

    if (selectedFile.size > MAX_ZIP_SIZE_BYTES) {
      setErrorMsg(buildOversizeZipMessage(selectedFile.size));
      return;
    }

    setIsLoading(true);
    try {
      const data = await ingestZipRepository(selectedFile);
      onRepositoryIngested(data.repository);
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Failed to ingest ZIP archive.'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleFileChange = (file) => {
    setErrorMsg('');
    if (!file) return;
    if (file.size > MAX_ZIP_SIZE_BYTES) {
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setErrorMsg(buildOversizeZipMessage(file.size));
      return;
    }
    setSelectedFile(file);
  };

  return (
    <section className="relative">
      {/* Top Deep Indigo Header Band matching OpenReplay tool page (00:33 / 00:38) */}
      <div className="aevryn-hero-bg px-6 pt-12 pb-24 text-white">
        <div className="mx-auto max-w-5xl">
          <div className="font-mono text-xs text-indigo-200/80">
            Workspace <span className="mx-1.5 text-indigo-400">›</span>{' '}
            <span className="text-white">Repository Analyzer</span>
          </div>

          <h1 className="mt-5 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl md:text-5xl">
            Repository Analyzer
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-indigo-100/80 sm:text-base">
            Connect a public GitHub URL or upload a ZIP archive to generate a layered architecture
            map, trace multi-hop execution flows, and inspect source code — with zero script
            execution.
          </p>
        </div>
      </div>

      {/* Prominent White Centered Drop/Ingestion Card overlapping hero band (exact OpenReplay style) */}
      <div id="ingest" className="relative z-10 mx-auto -mt-14 max-w-5xl px-6 pb-8">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_24px_60px_-24px_rgba(15,23,42,0.18)] md:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                Source Input
              </span>
              {isAnonymousPreview && (
                <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#394eff]">
                  Anonymous Preview Enabled
                </span>
              )}
            </div>

            {/* Clean Segmented Toggle */}
            <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('github');
                  setErrorMsg('');
                }}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  mode === 'github'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                GitHub URL
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('zip');
                  setErrorMsg('');
                }}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  mode === 'zip'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                ZIP Upload
              </button>
            </div>
          </div>

          {mode === 'github' ? (
            <form onSubmit={handleGithubSubmit} className="mt-5">
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <GitBranch className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="url"
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    disabled={isLoading}
                    placeholder="https://github.com/owner/repository"
                    className="w-full rounded-2xl border border-slate-300 bg-slate-50/70 py-3.5 pr-4 pl-11 font-mono text-sm text-slate-900 placeholder-slate-400 outline-none transition focus:border-[#394eff] focus:bg-white focus:ring-2 focus:ring-[#394eff]/15 disabled:opacity-60"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="aevryn-btn-blue inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-semibold text-white transition disabled:opacity-60 cursor-pointer"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Cloning...
                    </>
                  ) : (
                    <>
                      Analyze Repo
                      <ArrowUpRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5">
                  <ShieldCheck className="h-3 w-3 text-emerald-600" />
                  HTTPS github.com
                </span>
                <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5">
                  Shallow clone
                </span>
                <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5">
                  No script execution
                </span>
              </div>
            </form>
          ) : isAnonymousPreview ? (
            <div className="mt-5 rounded-2xl border border-dashed border-indigo-200 bg-indigo-50/50 p-7 text-center">
              <FileArchive className="mx-auto h-7 w-7 text-[#394eff]" />
              <p className="mt-3 text-sm font-bold text-slate-900">
                Sign in to upload ZIP archives
              </p>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
                Anonymous preview supports public GitHub URLs only. Create an account to upload
                private ZIP archives, trace data flows, and run Bug Investigator.
              </p>
              {onRequireAuth && (
                <button
                  type="button"
                  onClick={() => onRequireAuth('Sign in or register to upload ZIP archives.')}
                  className="aevryn-btn-blue mt-4 inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold text-white transition cursor-pointer"
                >
                  Sign In / Register
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleZipSubmit} className="mt-5">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleFileChange(e.dataTransfer.files?.[0]);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
                  isDragging
                    ? 'border-[#394eff] bg-indigo-50'
                    : 'border-slate-300 bg-slate-50/70 hover:border-[#394eff]/60 hover:bg-indigo-50/40'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e) => handleFileChange(e.target.files?.[0])}
                />
                {selectedFile ? (
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-[#394eff]">
                      <FileArchive className="h-5 w-5" />
                    </div>
                    <div className="text-left">
                      <p className="font-mono text-xs font-semibold text-slate-900">
                        {selectedFile.name}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {formatFileSize(selectedFile.size)} / {MAX_ZIP_SIZE_MB} MB max · Click to replace
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-100 text-[#394eff]">
                      <Upload className="h-5 w-5" />
                    </div>
                    <p className="mt-3 text-sm font-medium text-slate-700">
                      Drop a <span className="font-mono font-semibold text-slate-950">.zip</span>{' '}
                      repository here, or{' '}
                      <span className="font-semibold text-[#394eff] underline">browse</span>
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-slate-500">
                      Max size: <span className="font-semibold text-slate-700">{MAX_ZIP_SIZE_MB} MB</span> · Magic-byte verified · Traversal &amp; ZIP-bomb protected
                    </p>
                  </>
                )}
              </div>

              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={isLoading || !selectedFile}
                  className="aevryn-btn-blue inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-2.5 text-sm font-semibold text-white transition disabled:opacity-50 cursor-pointer"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Extracting...
                    </>
                  ) : (
                    <>
                      Ingest Archive
                      <ArrowUpRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {errorMsg && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {healthError && (
            <p className="mt-3 font-mono text-[11px] text-rose-600">{healthError}</p>
          )}
        </div>
      </div>
    </section>
  );
}
