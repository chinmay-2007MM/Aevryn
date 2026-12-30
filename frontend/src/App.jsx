import { useCallback, useEffect, useRef, useState } from 'react';
import Navbar from './components/Navbar';
import LandingPage from './components/LandingPage';
import HeroSection from './components/HeroSection';
import RepositorySummary from './components/RepositorySummary';
import RepositorySwitcher from './components/RepositorySwitcher';
import ArchitectureExplorer from './components/ArchitectureExplorer';
import DataFlowExplorer from './components/DataFlowExplorer';
import CodebaseTimeMachine from './components/time-machine/CodebaseTimeMachine';
import RepositoryAssistant from './components/RepositoryAssistant';
import BugInvestigator from './components/BugInvestigator';
import CodeViewerDrawer from './components/CodeViewerDrawer';
import FeatureReleaseCenter from './components/release/FeatureReleaseCenter';
import AboutPage from './components/AboutPage';
import FeedbackPage from './components/FeedbackPage';
import Footer from './components/Footer';
import AuthGate from './components/AuthGate';
import {
  apiClient,
  cancelRepositoryAnalysis,
  deleteRepository,
  fetchAnalysisStatus,
  fetchAuthConfig,
  fetchCurrentUser,
  fetchHealthStatus,
  fetchRepositoryAnalysis,
  fetchRepositoryGraph,
  fetchUserRepositories,
  logoutAccount,
  startRepositoryAnalysis,
} from './services/api';
import {
  executeWorkspaceReset,
  isCurrentRepoRequest,
  resolvePostAuthWorkspaceTransition,
} from './utils/previewActions';
import {
  AUTH_CONFIG_UNAVAILABLE_NOTICE,
  resolveAuthConfigState,
  resolveAuthOpenState,
  shouldShowReleaseAuthGate,
  shouldShowWorkspaceAuthGate,
} from './utils/authNav';

const VALID_PAGES = new Set(['landing', 'workspace', 'release', 'about', 'feedback']);

function getInitialPage() {
  const hash = window.location.hash.replace('#', '').trim();
  return VALID_PAGES.has(hash) ? hash : 'landing';
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [activePage, setActivePage] = useState(getInitialPage);
  const [ingestedRepo, setIngestedRepo] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [graph, setGraph] = useState(null);
  const [analysisJob, setAnalysisJob] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState('architecture');
  const [codeViewerTarget, setCodeViewerTarget] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(null);
  const [authConfigState, setAuthConfigState] = useState('loading');
  const [inviteRequired, setInviteRequired] = useState(false);
  const [authUser, setAuthUser] = useState(null);
  const [sessionNotice, setSessionNotice] = useState('');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState('login');
  const [previewQuota, setPreviewQuota] = useState(null);
  const [isDeletingPreview, setIsDeletingPreview] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [workspaceNotice, setWorkspaceNotice] = useState('');
  const [savedRepositories, setSavedRepositories] = useState([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState('');
  const deletingPreviewRef = useRef(false);
  const pollTimerRef = useRef(null);
  const analysisRequestRef = useRef(0);
  const reposRequestRef = useRef(0);
  const activeRepoIdRef = useRef(null);

  useEffect(() => {
    activeRepoIdRef.current = ingestedRepo?.id || null;
  }, [ingestedRepo?.id]);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const loadHealth = useCallback(async () => {
    try {
      setHealthError('');
      const data = await fetchHealthStatus();
      setHealth(data);
    } catch (err) {
      setHealth(null);
      setHealthError(err?.message || 'Unable to reach backend /api/health');
    }
  }, []);

  useEffect(() => {
    loadHealth();
  }, [loadHealth]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await fetchAuthConfig();
        if (cancelled) return;
        const configState = resolveAuthConfigState(cfg);
        setAuthConfigState(configState);
        if (configState === 'unavailable') {
          setAuthEnabled(null);
          setInviteRequired(false);
          setSessionNotice(AUTH_CONFIG_UNAVAILABLE_NOTICE);
          return;
        }
        const enabled = configState === 'enabled';
        setAuthEnabled(enabled);
        setInviteRequired(Boolean(cfg?.inviteRequired));
        if (enabled) {
          try {
            const me = await fetchCurrentUser();
            if (!cancelled && me?.user) setAuthUser(me.user);
          } catch {
            if (!cancelled) setAuthUser(null);
          }
        }
      } catch {
        if (!cancelled) {
          setAuthConfigState('unavailable');
          setAuthEnabled(null);
          setInviteRequired(false);
          setSessionNotice(AUTH_CONFIG_UNAVAILABLE_NOTICE);
        }
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const interceptorId = apiClient.interceptors.response.use(
      (response) => response,
      (error) => {
        const status = error?.response?.status;
        const url = String(error?.config?.url || '');
        if (authEnabled && authUser && status === 401 && !url.includes('/api/auth/')) {
          setAuthUser(null);
          setAuthInitialMode('login');
          setSessionNotice('Your session expired. Please sign in again.');
          setShowAuthModal(true);
          stopPolling();
        }
        return Promise.reject(error);
      }
    );
    return () => {
      apiClient.interceptors.response.eject(interceptorId);
    };
  }, [authEnabled, authUser, stopPolling]);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace('#', '').trim();
      if (VALID_PAGES.has(hash)) {
        setActivePage(hash);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handleNavigate = useCallback((pageId, tabId = null) => {
    if (VALID_PAGES.has(pageId)) {
      setActivePage(pageId);
      window.location.hash = pageId;
      if (pageId === 'workspace') {
        setShowAuthModal(false);
        setSessionNotice('');
      }
    }
    if (tabId) {
      setActiveWorkspaceTab(tabId);
    }
  }, []);

  const pollAnalysis = useCallback(
    async (repositoryId, requestId) => {
      try {
        const statusRes = await fetchAnalysisStatus(repositoryId);
        if (
          !isCurrentRepoRequest({
            requestId,
            activeRequestId: analysisRequestRef.current,
            requestedRepositoryId: repositoryId,
            activeRepositoryId: activeRepoIdRef.current,
          })
        ) {
          return;
        }
        const job = statusRes?.analysisJob || null;
        setAnalysisJob(job);

        if (job?.status === 'completed' || job?.status === 'partial') {
          if (statusRes.analysis) {
            setAnalysis(statusRes.analysis);
          }
          const graphRes = await fetchRepositoryGraph(repositoryId);
          if (
            !isCurrentRepoRequest({
              requestId,
              activeRequestId: analysisRequestRef.current,
              requestedRepositoryId: repositoryId,
              activeRepositoryId: activeRepoIdRef.current,
            })
          ) {
            return;
          }
          setGraph(graphRes.graph);
          setIsAnalyzing(false);
          stopPolling();
          if (authEnabled === true && authUser) {
            fetchUserRepositories()
              .then((res) => {
                if (Array.isArray(res?.repositories)) {
                  setSavedRepositories(res.repositories);
                }
              })
              .catch(() => {});
          }
          return;
        }

        if (job?.status === 'failed' || job?.status === 'cancelled') {
          setAnalysisError(
            job.error ||
              (job.status === 'cancelled'
                ? 'Analysis was cancelled. Any previously completed graph is preserved.'
                : 'Analysis failed.')
          );
          setIsAnalyzing(false);
          stopPolling();
          return;
        }

        pollTimerRef.current = setTimeout(() => {
          pollAnalysis(repositoryId, requestId);
        }, 1200);
      } catch (err) {
        if (
          !isCurrentRepoRequest({
            requestId,
            activeRequestId: analysisRequestRef.current,
            requestedRepositoryId: repositoryId,
            activeRepositoryId: activeRepoIdRef.current,
          })
        ) {
          return;
        }
        setAnalysisError(
          err?.response?.data?.error || err?.message || 'Unable to fetch analysis progress.'
        );
        setIsAnalyzing(false);
        stopPolling();
      }
    },
    [authEnabled, authUser, stopPolling]
  );

  const runAstAnalysis = useCallback(
    async (repository) => {
      const targetRepo = repository || ingestedRepo;
      if (!targetRepo?.id) return;

      stopPolling();
      const requestId = ++analysisRequestRef.current;
      activeRepoIdRef.current = targetRepo.id;
      setIsAnalyzing(true);
      setAnalysisError('');
      try {
        const startRes = await startRepositoryAnalysis(targetRepo.id);
        if (
          !isCurrentRepoRequest({
            requestId,
            activeRequestId: analysisRequestRef.current,
            requestedRepositoryId: targetRepo.id,
            activeRepositoryId: activeRepoIdRef.current,
          })
        ) {
          return;
        }
        setAnalysisJob(startRes?.analysisJob || null);
        pollTimerRef.current = setTimeout(() => {
          pollAnalysis(targetRepo.id, requestId);
        }, 400);
      } catch (err) {
        if (
          !isCurrentRepoRequest({
            requestId,
            activeRequestId: analysisRequestRef.current,
            requestedRepositoryId: targetRepo.id,
            activeRepositoryId: activeRepoIdRef.current,
          })
        ) {
          return;
        }
        setAnalysisError(
          err?.response?.data?.error || err?.message || 'Unable to start AST analysis.'
        );
        setIsAnalyzing(false);
      }
    },
    [ingestedRepo, pollAnalysis, stopPolling]
  );

  const cancelAstAnalysis = useCallback(async () => {
    if (!ingestedRepo?.id) return;
    try {
      const res = await cancelRepositoryAnalysis(ingestedRepo.id);
      if (res?.analysisJob) setAnalysisJob(res.analysisJob);
      setAnalysisError('Cancellation requested. Previously completed results are preserved.');
    } catch (err) {
      setAnalysisError(err?.response?.data?.error || err?.message || 'Failed to cancel analysis.');
    } finally {
      setIsAnalyzing(false);
      stopPolling();
    }
  }, [ingestedRepo, stopPolling]);

  const loadUserRepositories = useCallback(async () => {
    if (authEnabled !== true || !authUser) {
      reposRequestRef.current += 1;
      setSavedRepositories([]);
      setReposLoading(false);
      setReposError('');
      return;
    }
    const requestId = ++reposRequestRef.current;
    setReposLoading(true);
    setReposError('');
    try {
      const data = await fetchUserRepositories();
      if (requestId !== reposRequestRef.current) return;
      setSavedRepositories(Array.isArray(data?.repositories) ? data.repositories : []);
    } catch (err) {
      if (requestId !== reposRequestRef.current) return;
      setReposError(
        err?.response?.data?.error || err?.message || 'Unable to load your repositories.'
      );
    } finally {
      if (requestId === reposRequestRef.current) {
        setReposLoading(false);
      }
    }
  }, [authEnabled, authUser]);

  useEffect(() => {
    if (authEnabled === true && authUser) {
      loadUserRepositories();
    } else {
      reposRequestRef.current += 1;
      setSavedRepositories([]);
      setReposLoading(false);
      setReposError('');
    }
  }, [authEnabled, authUser, loadUserRepositories]);

  const handleRepositoryIngested = (repo) => {
    stopPolling();
    analysisRequestRef.current += 1;
    activeRepoIdRef.current = repo?.id || null;
    setIngestedRepo(repo);
    setAnalysis(null);
    setGraph(null);
    setAnalysisJob(null);
    setAnalysisError('');
    setDeleteError('');
    setWorkspaceNotice('');
    setActiveWorkspaceTab('architecture');
    setPreviewQuota(
      repo?.previewMode
        ? { used: 0, remaining: repo.previewChatLimit || 5, limit: repo.previewChatLimit || 5 }
        : null
    );
    if (authEnabled === true && authUser) {
      loadUserRepositories();
    }
    runAstAnalysis(repo);
  };

  const handleSelectSavedRepository = useCallback(
    async (repo) => {
      if (!repo?.id) return;
      stopPolling();
      const requestId = ++analysisRequestRef.current;
      activeRepoIdRef.current = repo.id;
      setIngestedRepo(repo);
      setAnalysis(null);
      setGraph(null);
      setAnalysisJob(null);
      setIsAnalyzing(false);
      setAnalysisError('');
      setDeleteError('');
      setWorkspaceNotice('');
      setCodeViewerTarget(null);
      setPreviewQuota(null);
      setActiveWorkspaceTab('architecture');

      if (!repo.analyzed) {
        setIsAnalyzing(true);
        try {
          const statusRes = await fetchAnalysisStatus(repo.id);
          if (
            !isCurrentRepoRequest({
              requestId,
              activeRequestId: analysisRequestRef.current,
              requestedRepositoryId: repo.id,
              activeRepositoryId: activeRepoIdRef.current,
            })
          ) {
            return;
          }
          const job = statusRes?.analysisJob || null;
          setAnalysisJob(job);
          if (job?.status === 'running' || job?.status === 'queued') {
            pollTimerRef.current = setTimeout(() => {
              pollAnalysis(repo.id, requestId);
            }, 400);
          } else if (statusRes?.hasCompletedAnalysis) {
            const [analysisRes, graphRes] = await Promise.all([
              fetchRepositoryAnalysis(repo.id),
              fetchRepositoryGraph(repo.id),
            ]);
            if (
              !isCurrentRepoRequest({
                requestId,
                activeRequestId: analysisRequestRef.current,
                requestedRepositoryId: repo.id,
                activeRepositoryId: activeRepoIdRef.current,
              })
            ) {
              return;
            }
            setAnalysis(analysisRes?.analysis || null);
            setGraph(graphRes?.graph || null);
            setIsAnalyzing(false);
          } else {
            setIsAnalyzing(false);
          }
        } catch (err) {
          if (
            !isCurrentRepoRequest({
              requestId,
              activeRequestId: analysisRequestRef.current,
              requestedRepositoryId: repo.id,
              activeRepositoryId: activeRepoIdRef.current,
            })
          ) {
            return;
          }
          setAnalysisError(
            err?.response?.data?.error || err?.message || 'Unable to load repository status.'
          );
          setIsAnalyzing(false);
        }
        return;
      }

      setIsAnalyzing(true);
      try {
        const [analysisRes, graphRes] = await Promise.all([
          fetchRepositoryAnalysis(repo.id),
          fetchRepositoryGraph(repo.id),
        ]);
        if (
          !isCurrentRepoRequest({
            requestId,
            activeRequestId: analysisRequestRef.current,
            requestedRepositoryId: repo.id,
            activeRepositoryId: activeRepoIdRef.current,
          })
        ) {
          return;
        }
        setAnalysis(analysisRes?.analysis || null);
        setGraph(graphRes?.graph || null);
      } catch (err) {
        if (
          !isCurrentRepoRequest({
            requestId,
            activeRequestId: analysisRequestRef.current,
            requestedRepositoryId: repo.id,
            activeRepositoryId: activeRepoIdRef.current,
          })
        ) {
          return;
        }
        setAnalysisError(
          err?.response?.data?.error ||
            err?.message ||
            'Unable to load analysis and graph for the selected repository.'
        );
      } finally {
        if (
          isCurrentRepoRequest({
            requestId,
            activeRequestId: analysisRequestRef.current,
            requestedRepositoryId: repo.id,
            activeRepositoryId: activeRepoIdRef.current,
          })
        ) {
          setIsAnalyzing(false);
        }
      }
    },
    [pollAnalysis, stopPolling]
  );

  const isAnonymousPreview = authEnabled === true && !authUser;

  const clearWorkspaceState = useCallback(() => {
    stopPolling();
    analysisRequestRef.current += 1;
    activeRepoIdRef.current = null;
    setIngestedRepo(null);
    setAnalysis(null);
    setGraph(null);
    setAnalysisJob(null);
    setIsAnalyzing(false);
    setAnalysisError('');
    setCodeViewerTarget(null);
    setPreviewQuota(null);
    setDeleteError('');
  }, [stopPolling]);

  const handleReset = useCallback(() => {
    executeWorkspaceReset({
      isAnonymousPreview,
      repositoryId: ingestedRepo?.id || null,
      deleteRepositoryFn: deleteRepository,
      resetState: clearWorkspaceState,
      inFlightRef: deletingPreviewRef,
      setIsDeleting: setIsDeletingPreview,
      setDeleteError,
    });
  }, [clearWorkspaceState, ingestedRepo?.id, isAnonymousPreview]);

  const handleAuthenticated = (user) => {
    const transition = resolvePostAuthWorkspaceTransition({
      wasAnonymousPreview: isAnonymousPreview,
      activeRepository: ingestedRepo,
    });
    if (transition.clearWorkspace) {
      clearWorkspaceState();
    }
    setWorkspaceNotice(transition.notice);
    setAuthUser(user);
    setSessionNotice('');
    setShowAuthModal(false);
    setPreviewQuota(null);
    setDeleteError('');
  };

  const handleOpenAuth = useCallback(
    (mode = 'login', notice = '') => {
      const next = resolveAuthOpenState({
        mode,
        notice,
        activePage,
        authEnabled,
        authConfigState,
      });
      setAuthInitialMode(next.authInitialMode);
      setSessionNotice(next.sessionNotice);
      setShowAuthModal(next.showAuthModal);
      if (next.activePage !== activePage) {
        setActivePage(next.activePage);
        window.location.hash = next.activePage;
      }
    },
    [activePage, authConfigState, authEnabled]
  );

  const handleRequireAuth = useCallback(
    (notice = 'Sign in or register to unlock this feature.') => {
      handleOpenAuth('login', notice);
    },
    [handleOpenAuth]
  );

  const handleCancelAuth = useCallback(() => {
    setShowAuthModal(false);
    setSessionNotice('');
  }, []);

  const handleLogout = async () => {
    try {
      await logoutAccount();
    } catch {
      // Clear local session state even if server logout fails
    }
    reposRequestRef.current += 1;
    setSavedRepositories([]);
    setReposLoading(false);
    setReposError('');
    setAuthUser(null);
    setSessionNotice('');
    setShowAuthModal(false);
    setAuthInitialMode('login');
    clearWorkspaceState();
  };
  const gatedTabNotice = {
    dataflow: 'Sign in to use Data-Flow Tracing.',
    timemachine: 'Sign in to use Codebase Time Machine and change-impact planning.',
    investigate: 'Sign in to use the structured Bug Investigator.',
  };

  const handleSelectWorkspaceTab = (tabId) => {
    if (isAnonymousPreview && gatedTabNotice[tabId]) {
      handleRequireAuth(gatedTabNotice[tabId]);
      return;
    }
    setActiveWorkspaceTab(tabId);
  };

  const showingWorkspaceAuth =
    activePage === 'workspace' &&
    shouldShowWorkspaceAuthGate({ authReady, authUser, showAuthModal });
  const showingReleaseAuth =
    activePage === 'release' &&
    shouldShowReleaseAuthGate({ authReady, authEnabled, authUser });

  if (showingWorkspaceAuth) {
    return (
      <AuthGate
        initialMode={authInitialMode}
        inviteRequired={inviteRequired}
        onAuthenticated={handleAuthenticated}
        onCancel={handleCancelAuth}
        sessionNotice={sessionNotice}
      />
    );
  }

  if (showingReleaseAuth) {
    return (
      <AuthGate
        initialMode={authInitialMode}
        inviteRequired={inviteRequired}
        onAuthenticated={handleAuthenticated}
        onCancel={() => handleNavigate('workspace')}
        sessionNotice={sessionNotice}
      />
    );
  }

  return (
    <div className="relative flex min-h-screen flex-col bg-[#f6f7fb] text-slate-900">
      <Navbar
        health={health}
        healthError={healthError}
        activePage={activePage}
        onNavigate={handleNavigate}
        user={authUser}
        onLogin={() => handleOpenAuth('login')}
        onSignUp={() => handleOpenAuth('register')}
        onLogout={authUser ? handleLogout : null}
      />

      <main className="flex-1">
        {activePage === 'landing' && <LandingPage onNavigate={handleNavigate} />}

        {activePage === 'workspace' && !authReady && (
          <div className="py-20 text-center font-mono text-xs text-slate-500">
            Checking session...
          </div>
        )}

        {activePage === 'workspace' &&
          authReady &&
          !shouldShowWorkspaceAuthGate({ authReady, authUser, showAuthModal }) && (
          <div className="animate-fade-up bg-[#f6f7fb] pb-12">
            {workspaceNotice && (
              <div className="mx-auto max-w-5xl px-6 pt-5">
                <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
                  <span>{workspaceNotice}</span>
                  <button
                    type="button"
                    onClick={() => setWorkspaceNotice('')}
                    className="shrink-0 font-semibold text-amber-900 underline cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            <HeroSection
              health={health}
              healthError={healthError}
              onRefreshHealth={loadHealth}
              onRepositoryIngested={handleRepositoryIngested}
              isAnonymousPreview={isAnonymousPreview}
              onRequireAuth={handleRequireAuth}
            />
            {authEnabled === true && authUser && (
              <RepositorySwitcher
                repositories={savedRepositories}
                activeRepositoryId={ingestedRepo?.id || null}
                loading={reposLoading}
                error={reposError}
                onSelectRepository={handleSelectSavedRepository}
                onRefresh={loadUserRepositories}
              />
            )}
            <RepositorySummary
              repository={ingestedRepo}
              analysis={analysis}
              analysisJob={analysisJob}
              isAnalyzing={isAnalyzing}
              analysisError={analysisError}
              onRunAnalysis={() => runAstAnalysis(ingestedRepo)}
              onCancelAnalysis={cancelAstAnalysis}
              onReset={handleReset}
              isDeleting={isDeletingPreview}
              deleteError={deleteError}
              resetLabel={isAnonymousPreview ? 'Delete Preview & Reset' : 'Ingest Another'}
            />

            {graph && (
              <div className="mx-auto mb-6 max-w-7xl px-6">
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspaceTab('architecture')}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                      activeWorkspaceTab === 'architecture'
                        ? 'bg-[#394eff] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                    }`}
                  >
                    Architecture Graph
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspaceTab('dataflow')}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                      activeWorkspaceTab === 'dataflow'
                        ? 'bg-[#394eff] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                    }`}
                  >
                    Data-Flow Tracer
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspaceTab('timemachine')}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                      activeWorkspaceTab === 'timemachine'
                        ? 'bg-[#394eff] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                    }`}
                  >
                    Codebase Time Machine
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspaceTab('assistant')}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                      activeWorkspaceTab === 'assistant'
                        ? 'bg-[#394eff] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                    }`}
                  >
                    AI Assistant
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectWorkspaceTab('investigate')}
                    className={`rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                      activeWorkspaceTab === 'investigate'
                        ? 'bg-[#394eff] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                    }`}
                  >
                    Bug Investigator
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavigate('release')}
                    className="ml-auto rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-[#394eff] transition hover:bg-indigo-100 cursor-pointer"
                  >
                    Open Flagsmith Release Center →
                  </button>
                </div>
              </div>
            )}

            {graph && activeWorkspaceTab === 'architecture' && (
              <ArchitectureExplorer
                graph={graph}
                analysis={analysis}
                onOpenSource={setCodeViewerTarget}
              />
            )}
            {graph && activeWorkspaceTab === 'dataflow' && (
              <DataFlowExplorer
                repositoryId={ingestedRepo.id}
                onOpenSource={setCodeViewerTarget}
              />
            )}
            {graph && activeWorkspaceTab === 'timemachine' && (
              <CodebaseTimeMachine
                repositoryId={ingestedRepo.id}
                graph={graph}
                onOpenSource={setCodeViewerTarget}
              />
            )}
            {graph && activeWorkspaceTab === 'assistant' && (
              <RepositoryAssistant
                repositoryId={ingestedRepo.id}
                repositoryName={ingestedRepo.name}
                onOpenArchitecture={() => setActiveWorkspaceTab('architecture')}
                onOpenSource={setCodeViewerTarget}
                isAnonymousPreview={isAnonymousPreview}
                previewQuota={previewQuota}
                onPreviewQuotaChange={setPreviewQuota}
                onRequireAuth={handleRequireAuth}
              />
            )}
            {graph && activeWorkspaceTab === 'investigate' && (
              <BugInvestigator
                repositoryId={ingestedRepo.id}
                repositoryName={ingestedRepo.name}
                onOpenSource={setCodeViewerTarget}
                onOpenAssistant={() => setActiveWorkspaceTab('assistant')}
              />
            )}
          </div>
        )}

        {activePage === 'release' && !authReady && (
          <div className="py-20 text-center font-mono text-xs text-slate-500">
            Checking session...
          </div>
        )}

        {activePage === 'release' &&
          authReady &&
          !shouldShowReleaseAuthGate({ authReady, authEnabled, authUser }) && (
          <div className="aevryn-hero-bg min-h-[75vh] animate-fade-up pt-10 text-zinc-100">
            <FeatureReleaseCenter repositoryId={ingestedRepo?.id || null} />
          </div>
        )}

        {activePage === 'about' && (
          <AboutPage health={health} onNavigate={handleNavigate} />
        )}

        {activePage === 'feedback' && (
          <FeedbackPage
            user={authUser}
            activeRepo={ingestedRepo}
            onNavigate={handleNavigate}
          />
        )}
      </main>

      <Footer health={health} onNavigate={handleNavigate} />

      <CodeViewerDrawer
        repositoryId={ingestedRepo?.id || null}
        target={codeViewerTarget}
        onClose={() => setCodeViewerTarget(null)}
      />
    </div>
  );
}
