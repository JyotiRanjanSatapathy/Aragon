import { DataSource } from 'typeorm';

import { config } from '../config/env';
import { ImageAsset } from './entities/ImageAsset';
import { User } from './entities/User';

export const appDataSource = new DataSource({
  type: 'postgres',
  host: config.PGHOST,
  port: config.PGPORT,
  username: config.PGUSER,
  password: config.PGPASSWORD,
  database: config.PGDATABASE,
  ssl: config.PGSSL
    ? { rejectUnauthorized: config.PGSSL_REJECT_UNAUTHORIZED }
    : false,
  entities: [ImageAsset, User],
  synchronize: true,
  logging: false,
  poolSize: 20,
  extra: {
    max: 20,
    statement_timeout: 10_000,
    query_timeout: 10_000,
  },
});
