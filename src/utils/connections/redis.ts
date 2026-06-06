import { createClient, type RedisClientType } from 'redis';

import { config } from '../../config/env';

let redisClient: RedisClientType | null = null;

export async function connectRedis(): Promise<RedisClientType> {
  if (redisClient?.isOpen) {
    return redisClient;
  }

  redisClient = createClient({ url: config.REDIS_URL });
  redisClient.on('error', (error) => {
    console.error('Redis connection error', error);
  });

  await redisClient.connect();
  return redisClient;
}

export async function disconnectRedis(): Promise<void> {
  if (!redisClient?.isOpen) {
    return;
  }

  await redisClient.quit();
}