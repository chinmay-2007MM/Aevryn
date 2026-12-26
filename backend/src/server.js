import { createApp } from './app.js';
import { env } from './config/env.js';
import { createDatabaseRuntime } from './db/database.js';
import {
  startSessionCleanupService,
  stopSessionCleanupService,
} from './services/sessionCleanupService.js';
import { createGracefulShutdown } from './utils/gracefulShutdown.js';

const app = createApp();

const databaseRuntime = createDatabaseRuntime();

async function startServer() {
  await databaseRuntime.initialize();
  const server = app.listen(env.port, env.host, () => {
    startSessionCleanupService();
    console.log(`RepoMind AI backend listening on ${env.host}:${env.port}`);
  });

  const shutdown = createGracefulShutdown({
    server,
    stopCleanup: stopSessionCleanupService,
    closeDatabase: () => databaseRuntime.close(),
    timeoutMs: env.shutdownTimeoutMs,
  });

  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
}

startServer().catch((error) => {
  console.error(`[startup] Backend stopped: ${error?.code || 'STARTUP_FAILED'}`);
  process.exitCode = 1;
});
