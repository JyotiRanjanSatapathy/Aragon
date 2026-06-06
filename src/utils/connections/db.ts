import { appDataSource } from '../../db/dataSource';

export async function connectDb() {
  if (appDataSource.isInitialized) {
    return appDataSource;
  }

  return appDataSource.initialize();
}

export async function disconnectDb(): Promise<void> {
  if (!appDataSource.isInitialized) {
    return;
  }

  await appDataSource.destroy();
}