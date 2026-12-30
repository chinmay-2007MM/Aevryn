import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import multer from 'multer';
import { env } from './config/env.js';
import apiRoutes, { createApiRouter } from './routes/index.js';

export function createApp(options = {}) {
  const app = express();

  const trustProxy = options.trustProxy !== undefined ? options.trustProxy : env.trustProxy;
  if (trustProxy === true) {
    throw new Error('Insecure trustProxy configuration: boolean true is forbidden.');
  }
  app.set('trust proxy', trustProxy);

  app.use(helmet());
  app.use(
    cors({
      origin: options.frontendOrigin ?? env.frontendOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const router = createApiRouter(options);
  app.use('/api', router);

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: 'Not Found',
      path: req.originalUrl,
    });
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const effectiveMaxBytes = options.maxZipSizeBytes ?? env.ingestion.maxZipSizeBytes;
      const maxZipMb = Number((effectiveMaxBytes / (1024 * 1024)).toFixed(effectiveMaxBytes % (1024 * 1024) === 0 ? 0 : 2));
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `Uploaded ZIP archive exceeds the maximum allowed size of ${maxZipMb} MB. Please upload a smaller archive.`
          : err.message;
      res.status(status).json({
        success: false,
        error: message,
        code: err.code,
        ...(err.code === 'LIMIT_FILE_SIZE'
          ? { maxZipSizeBytes: effectiveMaxBytes, maxZipSizeMb: maxZipMb }
          : {}),
      });
      return;
    }

    const status = err.statusCode || 500;
    const isInternal = status >= 500 && env.nodeEnv === 'production';
    res.status(status).json({
      success: false,
      error: isInternal ? 'Internal Server Error' : err.message || 'Internal Server Error',
      code: err.code || 'INTERNAL_ERROR',
      ...(err.previewQuota ? { previewQuota: err.previewQuota } : {}),
    });
  });

  return app;
}
