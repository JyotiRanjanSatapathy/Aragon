import dotenv from 'dotenv';

dotenv.config();

function parseInteger(value: string | undefined, fallback: number): number {
  const parsed = parseInt(value ?? '', 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }
  return value.toLowerCase() === 'true';
}

function buildRedisUrl(): string {
  const host = process.env.REDIS_HOST || '127.0.0.1';
  const port = parseInteger(process.env.REDIS_PORT, 6379);
  const password = process.env.REDIS_PASSWORD;

  if (password) {
    return `redis://:${encodeURIComponent(password)}@${host}:${port}`;
  }

  return `redis://${host}:${port}`;
}

export const config = {
  PORT: parseInteger(process.env.PORT, 8080),
  AGENT_URL: process.env.AGENT_URL || '',
  META_APP_ID: process.env.META_APP_ID,
  META_APP_SECRET: process.env.META_APP_SECRET,
  PGHOST: process.env.PGHOST || 'localhost',
  PGUSER: process.env.PGUSER || 'postgres',
  PGPORT: parseInteger(process.env.PGPORT, 5432),
  PGDATABASE: process.env.PGDATABASE || 'postgres',
  PGPASSWORD: process.env.PGPASSWORD || '',
  PGSSL: parseBoolean(process.env.PGSSL, true),
  PGSSL_REJECT_UNAUTHORIZED: parseBoolean(process.env.PGSSL_REJECT_UNAUTHORIZED, false),
  CRYPTO_PUBLIC_KEY: process.env.PUBLIC_KEY || '',
  CRYPTO_PRIVATE_KEY: process.env.PRIVATE_KEY || '',
  JWT_SECRET: process.env.JWT_SECRET || '',
  JWT_TTL_DAYS: parseInteger(process.env.JWT_TTL_DAYS, 7),
  MAGIC_LINK_TTL_MIN: parseInteger(process.env.MAGIC_LINK_TTL_MIN, 15),
  IG_TOKEN_CACHE_TTL_SECONDS: parseInteger(
    process.env.IG_TOKEN_CACHE_TTL_SECONDS,
    60 * 60 * 24 * 60
  ), // default 60 days
  REDIS_HOST: process.env.REDIS_HOST || '127.0.0.1',
  REDIS_PORT: parseInteger(process.env.REDIS_PORT, 6379),
  REDIS_PASSWORD: process.env.REDIS_PASSWORD || '',
  REDIS_URL: buildRedisUrl(),

  // S3 object storage
  S3_REGION: process.env.S3_REGION || 'us-east-1',
  S3_BUCKET: process.env.S3_BUCKET || '',
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID || '',
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY || '',
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_FORCE_PATH_STYLE: parseBoolean(process.env.S3_FORCE_PATH_STYLE, true),

  // Image validation tuning
  MAX_UPLOAD_BYTES: parseInteger(process.env.MAX_UPLOAD_BYTES, 15 * 1024 * 1024),
  MIN_UPLOAD_BYTES: parseInteger(process.env.MIN_UPLOAD_BYTES, 50 * 1024),
  MIN_IMAGE_WIDTH: parseInteger(process.env.MIN_IMAGE_WIDTH, 600),
  MIN_IMAGE_HEIGHT: parseInteger(process.env.MIN_IMAGE_HEIGHT, 600),
  MIN_BLUR_SCORE: parseInteger(process.env.MIN_BLUR_SCORE, 8),
  SIMILARITY_HAMMING_THRESHOLD: parseInteger(process.env.SIMILARITY_HAMMING_THRESHOLD, 6),
  SIMILARITY_CANDIDATE_LIMIT: parseInteger(process.env.SIMILARITY_CANDIDATE_LIMIT, 750),
  MIN_FACE_AREA_RATIO: Number(process.env.MIN_FACE_AREA_RATIO ?? 0.04),
  IMAGE_WORKER_CONCURRENCY: parseInteger(process.env.IMAGE_WORKER_CONCURRENCY, 2),
  PROCESSED_IMAGE_FORMAT: (process.env.PROCESSED_IMAGE_FORMAT || 'jpeg').toLowerCase(),

  // Face detection
  AWS_REKOGNITION_ENABLED: parseBoolean(process.env.AWS_REKOGNITION_ENABLED, false),
};

const requiredConfig: Array<[string, string]> = [
  ['JWT_SECRET', config.JWT_SECRET],
  ['S3_BUCKET', config.S3_BUCKET],
  ['S3_ACCESS_KEY_ID', config.S3_ACCESS_KEY_ID],
  ['S3_SECRET_ACCESS_KEY', config.S3_SECRET_ACCESS_KEY],
];

const missing = requiredConfig.filter(([, value]) => !value).map(([name]) => name);

if (missing.length > 0) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}