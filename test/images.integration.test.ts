import 'reflect-metadata';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';

import { createApp } from '../src/app';
import { appDataSource } from '../src/db/dataSource';
import { ImageAsset } from '../src/db/entities/ImageAsset';

/**
 * Integration tests against REAL PostgreSQL + S3.
 *
 * These require working PG and S3 credentials in `.env`. They create and delete
 * real rows and S3 objects, so point them at a throwaway database/bucket.
 *
 * Run with: npm run test:integration
 */

const app = createApp();
const createdIds: string[] = [];

/** Builds a small but valid JPEG below the min-resolution threshold. */
async function makeTinyJpeg(): Promise<Buffer> {
  return sharp({
    create: { width: 32, height: 32, channels: 3, background: { r: 120, g: 80, b: 60 } },
  })
    .jpeg()
    .toBuffer();
}

/** Polls GET /images/:id until it reaches a terminal status. */
async function waitForTerminal(id: string, timeoutMs = 20_000): Promise<ImageAsset> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const res = await request(app).get(`/api/images/${id}`);
    expect(res.status).toBe(200);

    const image = res.body as ImageAsset;
    if (['accepted', 'rejected', 'failed'].includes(image.status)) {
      return image;
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Image ${id} did not reach a terminal status in time`);
}

beforeAll(async () => {
  if (!appDataSource.isInitialized) {
    await appDataSource.initialize();
  }
});

afterAll(async () => {
  if (createdIds.length > 0) {
    await Promise.allSettled(
      createdIds.map((id) => request(app).delete(`/api/images/${id}`))
    );
  }
  if (appDataSource.isInitialized) {
    await appDataSource.destroy();
  }
});

describe('GET /api/health', () => {
  it('returns ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('POST /api/images', () => {
  it('rejects a request with no file', async () => {
    const res = await request(app).post('/api/images');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('image file is required');
  });

  it('rejects an unsupported file format', async () => {
    const res = await request(app)
      .post('/api/images')
      .attach('image', Buffer.from('not an image'), {
        filename: 'note.txt',
        contentType: 'image/jpeg',
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Only JPG, PNG, and HEIC are supported');
  });

  it('accepts a valid upload (202) and processes it to a terminal status', async () => {
    const jpeg = await makeTinyJpeg();

    const res = await request(app)
      .post('/api/images')
      .attach('image', jpeg, { filename: 'tiny.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(202);
    expect(res.body.status).toBe('pending');
    expect(typeof res.body.id).toBe('string');

    createdIds.push(res.body.id);

    const image = await waitForTerminal(res.body.id);

    // 32x32 is below the min-resolution threshold, so it must be rejected.
    expect(image.status).toBe('rejected');
    expect(image.rejectionReasons).toContain('resolution_too_small');
  });
});

describe('GET /api/images', () => {
  it('returns a paginated list', async () => {
    const res = await request(app).get('/api/images?page=1&limit=5');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 5 });
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(typeof res.body.total).toBe('number');
  });
});

describe('GET /api/images/:id', () => {
  it('returns 404 for an unknown id', async () => {
    const res = await request(app).get(
      '/api/images/00000000-0000-0000-0000-000000000000'
    );
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Image not found');
  });
});

describe('DELETE /api/images/:id', () => {
  it('returns 404 for an unknown id', async () => {
    const res = await request(app).delete(
      '/api/images/00000000-0000-0000-0000-000000000000'
    );
    expect(res.status).toBe(404);
  });

  it('deletes an existing image (204)', async () => {
    const jpeg = await makeTinyJpeg();
    const created = await request(app)
      .post('/api/images')
      .attach('image', jpeg, { filename: 'to-delete.jpg', contentType: 'image/jpeg' });

    expect(created.status).toBe(202);
    await waitForTerminal(created.body.id);

    const del = await request(app).delete(`/api/images/${created.body.id}`);
    expect(del.status).toBe(204);

    const after = await request(app).get(`/api/images/${created.body.id}`);
    expect(after.status).toBe(404);
  });
});
