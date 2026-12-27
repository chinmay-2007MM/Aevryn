import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import {
  handleAnalyzeRepository,
  handleCancelRepositoryAnalysis,
  handleDeleteRepository,
  handleGenerateChangePlan,
  handleGetAnalysisStatus,
  handleGetFileContent,
  handleGetImpactAnalysisById,
  handleGetRepositoryAnalysis,
  handleGetRepositoryGraph,
  handleGetTraceById,
  handleGithubIngest,
  handleImpactAnalysis,
  handleListImpactAnalyses,
  handleListRepositories,
  handleListTraces,
  handleStartRepositoryAnalysis,
  handleTraceRepository,
  handleZipIngest,
} from '../controllers/repositoryController.js';

export function createRepositoryRouter(options = {}) {
  const router = Router();
  const maxZipSizeBytes = options.maxZipSizeBytes ?? env.ingestion.maxZipSizeBytes;
  const limiters = options.limiters || {};
  const generalLimiter = limiters.general || ((_req, _res, next) => next());
  const ingestionLimiter = limiters.ingestion || ((_req, _res, next) => next());
  const anonIngestionLimiter = limiters.anonIngestion || ingestionLimiter;
  const aiLimiter = limiters.aiAndAnalysis || ((_req, _res, next) => next());
  const anonAnalysisLimiter = limiters.anonAnalysis || aiLimiter;
  const requireAuth = options.requireAuth || ((_req, _res, next) => next());
  const previewOrAuth = options.previewOrAuth || requireAuth;
  const previewCreateOrAuth = options.previewCreateOrAuth || previewOrAuth;

  const chooseLimiter = (authLim, anonLim) => (req, res, next) =>
    req.principal?.type === 'anonymous_preview'
      ? anonLim(req, res, next)
      : authLim(req, res, next);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxZipSizeBytes,
      files: 1,
    },
  });

  // Account-only repository listing and ZIP uploads
  router.get('/', requireAuth, generalLimiter, handleListRepositories);
  router.post('/ingest/zip', requireAuth, ingestionLimiter, upload.single('file'), handleZipIngest);

  // Public GitHub preview-enabled routes (strict auth cookie check; anon uses HttpOnly hashed cookie)
  router.post(
    '/ingest/github',
    previewCreateOrAuth,
    chooseLimiter(ingestionLimiter, anonIngestionLimiter),
    handleGithubIngest
  );
  router.delete('/:repositoryId', previewOrAuth, generalLimiter, handleDeleteRepository);
  router.post(
    '/:repositoryId/analyze',
    previewOrAuth,
    chooseLimiter(aiLimiter, anonAnalysisLimiter),
    handleAnalyzeRepository
  );
  router.post(
    '/:repositoryId/analyze/start',
    previewOrAuth,
    chooseLimiter(aiLimiter, anonAnalysisLimiter),
    handleStartRepositoryAnalysis
  );
  router.get('/:repositoryId/analyze/status', previewOrAuth, generalLimiter, handleGetAnalysisStatus);
  router.post('/:repositoryId/analyze/cancel', previewOrAuth, generalLimiter, handleCancelRepositoryAnalysis);
  router.get('/:repositoryId/graph', previewOrAuth, generalLimiter, handleGetRepositoryGraph);
  router.get('/:repositoryId/analysis', previewOrAuth, generalLimiter, handleGetRepositoryAnalysis);
  router.get('/:repositoryId/files/content', previewOrAuth, generalLimiter, handleGetFileContent);

  // Account-only tracing & Codebase Time Machine routes
  router.post('/:repositoryId/trace', requireAuth, aiLimiter, handleTraceRepository);
  router.get('/:repositoryId/traces', requireAuth, generalLimiter, handleListTraces);
  router.get('/:repositoryId/traces/:traceId', requireAuth, generalLimiter, handleGetTraceById);
  router.post('/:repositoryId/impact-analysis', requireAuth, aiLimiter, handleImpactAnalysis);
  router.get('/:repositoryId/impact-analyses', requireAuth, generalLimiter, handleListImpactAnalyses);
  router.get('/:repositoryId/impact-analyses/:analysisId', requireAuth, generalLimiter, handleGetImpactAnalysisById);
  router.post('/:repositoryId/impact-analyses/:analysisId/plan', requireAuth, aiLimiter, handleGenerateChangePlan);

  return router;
}

export default createRepositoryRouter();
