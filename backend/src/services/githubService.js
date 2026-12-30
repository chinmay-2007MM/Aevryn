import { simpleGit } from 'simple-git';
import { env } from '../config/env.js';
import { SecurityValidationError, validateGitHubUrl } from '../utils/pathSecurity.js';
import { discoverRepositoryFiles } from './fileDiscoveryService.js';
import {
  beginSessionOperation,
  cleanupIngestionSession,
  completeIngestionSession,
  createIngestionSession,
  endSessionOperation,
  updatePersistedRepositoryLifecycle,
} from './sessionStore.js';

const MAX_REDIRECTS = 3;

/**
 * Verifies any HTTP redirects for the repository URL against the strict GitHub host policy.
 */
async function verifyRepositoryRedirects(initialUrl, fetchImpl) {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(currentUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(env.ingestion.gitCloneTimeoutMs, 10000)),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new SecurityValidationError(
          'Repository URL returned a redirect without a destination.',
          'INVALID_REDIRECT',
          400
        );
      }

      let resolvedLocation;
      try {
        resolvedLocation = new URL(location, currentUrl).toString();
      } catch {
        throw new SecurityValidationError('Malformed redirect URL.', 'INVALID_REDIRECT', 400);
      }

      const validatedRedirect = validateGitHubUrl(resolvedLocation);
      currentUrl = validatedRedirect.displayUrl;
      continue;
    }

    if (response.status === 404) {
      const err = new Error('GitHub repository not found or is private.');
      err.statusCode = 404;
      err.code = 'REPOSITORY_NOT_FOUND';
      throw err;
    }

    return currentUrl;
  }

  throw new SecurityValidationError('Too many redirects while validating repository URL.', 'TOO_MANY_REDIRECTS', 400);
}

async function defaultClone(cloneUrl, targetDir, timeoutMs) {
  const git = simpleGit({
    timeout: {
      block: timeoutMs,
    },
  });

  await git.clone(cloneUrl, targetDir, [
    '--depth',
    '1',
    '--single-branch',
    '--config',
    'core.symlinks=false',
    '--config',
    'submodule.recurse=false',
    '--config',
    'http.followRedirects=false',
  ]);
}

export async function ingestGithubRepository(repositoryUrl, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const cloneImpl = deps.cloneImpl || defaultClone;

  const validated = validateGitHubUrl(repositoryUrl);

  let resolvedUrl;
  try {
    resolvedUrl = await verifyRepositoryRedirects(validated.displayUrl, fetchImpl);
  } catch (err) {
    if (err instanceof SecurityValidationError || err.statusCode === 404) {
      throw err;
    }
    const networkErr = new Error('Unable to reach GitHub to verify repository.');
    networkErr.statusCode = 502;
    networkErr.code = 'GITHUB_NETWORK_ERROR';
    throw networkErr;
  }

  const finalValidated = validateGitHubUrl(resolvedUrl);
  const session = await createIngestionSession({
    name: finalValidated.repoName,
    source: 'github',
    ownerUserId: deps.ownerUserId || null,
    sessionType: deps.sessionType || 'authenticated',
    anonTokenHash: deps.anonTokenHash || null,
    ttlMs: deps.ttlMs ?? null,
    maxChatQuestions: deps.maxChatQuestions ?? null,
    sourceMetadata: { repositoryUrl: finalValidated.displayUrl },
    tempDirRoot: deps.tempDirRoot,
  });

  const guardedSession = beginSessionOperation(session.id);
  let guardReleased = false;
  const releaseGuard = () => {
    if (!guardReleased && guardedSession) {
      guardReleased = true;
      endSessionOperation(session.id);
    }
  };

  try {
    await cloneImpl(finalValidated.cloneUrl, session.tempDir, env.ingestion.gitCloneTimeoutMs);
    const discovery = await discoverRepositoryFiles(session.tempDir);
    completeIngestionSession(session.id, discovery);
    await updatePersistedRepositoryLifecycle(session.id, 'ready');

    return {
      id: session.id,
      name: session.name,
      source: session.source,
      status: 'completed',
      totalFiles: discovery.totalFiles,
      supportedFiles: discovery.supportedFiles,
      excludedFiles: discovery.excludedFiles,
      excludedBreakdown: discovery.excludedBreakdown || null,
      unsupportedExtensions: discovery.unsupportedExtensions || [],
      languages: discovery.languages,
    };
  } catch (err) {
    // Release our own guard BEFORE cleanup so deletion is not deferred as SESSION_ACTIVE
    releaseGuard();
    try {
      const cleanupImpl = deps.cleanupImpl || cleanupIngestionSession;
      await cleanupImpl(session.id);
    } catch {
      // Never hide or replace the original ingestion error
    }

    if (err instanceof SecurityValidationError || err.statusCode) {
      throw err;
    }

    const errMsg = String(err?.message || '');
    if (/timed?\s*out|block\s*timeout|etimedout|abort/i.test(errMsg)) {
      const timeoutErr = new Error(
        `Git clone timed out after ${Math.round(env.ingestion.gitCloneTimeoutMs / 1000)} seconds. Large repositories or monorepos may exceed safe clone limits — try uploading a scoped ZIP of a single package or service directory (up to 50 MB).`
      );
      timeoutErr.statusCode = 504;
      timeoutErr.code = 'GIT_CLONE_TIMEOUT';
      throw timeoutErr;
    }

    const cloneErr = new Error(
      'Failed to clone GitHub repository. Ensure the repository exists and is public.'
    );
    cloneErr.statusCode = 502;
    cloneErr.code = 'GIT_CLONE_FAILED';
    throw cloneErr;
  } finally {
    releaseGuard();
  }
}
