import cors from 'cors';
import express from 'express';
import multer from 'multer';

import { router } from './routes';
import { logger } from './utils/logger';

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json());

  // Log every request once it completes, with method, path, status, and latency.
  app.use((request, response, next) => {
    const startedAt = process.hrtime.bigint();
    response.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      logger.info('request', {
        method: request.method,
        path: request.originalUrl,
        status: response.statusCode,
        durationMs: Math.round(durationMs),
      });
    });
    next();
  });

  app.use('/api', router);

  app.use((error: unknown, request: express.Request, response: express.Response, _next: express.NextFunction) => {
    if (error instanceof multer.MulterError) {
      logger.warn('Upload rejected', { code: error.code, path: request.originalUrl });
      response.status(400).json({
        message: error.code === 'LIMIT_FILE_SIZE' ? 'File exceeds maximum size limit' : error.message,
      });
      return;
    }

    if (error instanceof Error) {
      logger.warn('Request error', { path: request.originalUrl, error });
      response.status(400).json({ message: error.message });
      return;
    }

    logger.error('Unexpected server error', { path: request.originalUrl, error });
    response.status(500).json({ message: 'Unexpected server error' });
  });

  return app;
}