import { connectDb, disconnectDb } from './db';
import { connectRedis, disconnectRedis } from './redis';
import { logger } from '../logger';

async function connectOptional(name: string, connect: () => Promise<unknown>): Promise<void> {
  try {
    await connect();
    logger.info('Service connected', { service: name });
  } catch (error) {
    logger.warn('Service connection failed, continuing without it', { service: name, error });
  }
}

export async function connectAllServices(): Promise<void> {
  // PostgreSQL is required; Redis is optional and must not block startup.
  await connectDb();
  logger.info('Service connected', { service: 'PostgreSQL' });
  await connectOptional('Redis', connectRedis);
}

export async function disconnectAllServices(): Promise<void> {
  await Promise.allSettled([disconnectRedis(), disconnectDb()]);
}