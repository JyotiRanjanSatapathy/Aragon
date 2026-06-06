import 'reflect-metadata';

import { createApp } from './app';
import { config } from './config/env';
import { connectAllServices, disconnectAllServices } from './utils/connections';
import { logger } from './utils/logger';

const app = createApp();

async function startServer(): Promise<void> {
  await connectAllServices();

  const server = app.listen(config.PORT, () => {
    logger.info('Server started', { port: config.PORT });
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info('Shutdown signal received', { signal });
    server.close(async () => {
      await disconnectAllServices();
      logger.info('Server stopped');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

void startServer().catch((error: unknown) => {
  logger.error('Failed to start server', { error });
  process.exit(1);
});