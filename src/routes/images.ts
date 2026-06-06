import { randomUUID } from 'node:crypto';

import { Router } from 'express';
import multer from 'multer';

import { config } from '../config/env';
import { appDataSource } from '../db/dataSource';
import { ImageAsset, ImageStatus } from '../db/entities/ImageAsset';
import { imageQueue } from '../modules/images/imageQueue';
import { detectMimeType, mapMimeTypeToFormat } from '../modules/images/imageUtils';
import { ACCEPTED_MIME_TYPES } from '../modules/images/types';
import { deleteObject, uploadObject } from '../services/s3Storage';
import { logger } from '../utils/logger';

const imagesRouter = Router();
const allowedMimeTypes = new Set<string>(ACCEPTED_MIME_TYPES);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_request, file, callback) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      callback(new Error('Unsupported file type'));
      return;
    }

    callback(null, true);
  },
});

function toPositiveInt(input: unknown, fallbackValue: number): number {
  const parsed = Number(input);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallbackValue;
  }

  return Math.floor(parsed);
}

function getUserId(request: { authUser?: unknown }): string | null {
  const authUser = request.authUser;

  if (authUser && typeof authUser === 'object' && 'sub' in authUser) {
    const sub = (authUser as { sub?: unknown }).sub;
    return typeof sub === 'string' ? sub : null;
  }

  return null;
}

function getRepository() {
  if (!appDataSource.isInitialized) {
    return null;
  }

  return appDataSource.getRepository(ImageAsset);
}

imagesRouter.post('/images', upload.single('image'), async (request, response) => {
  const repository = getRepository();

  if (!repository) {
    response.status(503).json({ message: 'Database unavailable' });
    return;
  }

  if (!request.file) {
    response.status(400).json({ message: 'image file is required' });
    return;
  }

  const detectedMimeType = await detectMimeType(request.file.buffer);

  if (!detectedMimeType) {
    response.status(400).json({ message: 'Only JPG, PNG, and HEIC are supported' });
    return;
  }

  const image = repository.create({
    originalKey: `images/original/${randomUUID()}`,
    originalFilename: request.file.originalname,
    userId: getUserId(request),
    mimeType: detectedMimeType,
    format: mapMimeTypeToFormat(detectedMimeType),
    sizeBytes: String(request.file.size),
    status: ImageStatus.PENDING,
    processedKey: null,
    width: null,
    height: null,
    pHash: null,
    blurScore: null,
    faceCount: null,
    minFaceAreaRatio: null,
    rejectionReasons: [],
    errorMessage: null,
    processedAt: null,
  });

  const savedImage = await repository.save(image);

  await uploadObject({
    key: savedImage.originalKey,
    body: request.file.buffer,
    contentType: detectedMimeType,
  });

  imageQueue.enqueue(savedImage.id);

  logger.info('Image uploaded and queued', {
    imageId: savedImage.id,
    mimeType: detectedMimeType,
    sizeBytes: request.file.size,
    userId: getUserId(request),
  });

  response.status(202).json({
    id: savedImage.id,
    status: savedImage.status,
    message: 'Image accepted for asynchronous validation',
  });
});

imagesRouter.get('/images', async (request, response) => {
  const repository = getRepository();

  if (!repository) {
    response.status(503).json({ message: 'Database unavailable' });
    return;
  }

  const page = toPositiveInt(request.query.page, 1);
  const limit = Math.min(100, toPositiveInt(request.query.limit, 20));

  const [items, total] = await repository.findAndCount({
    order: {
      createdAt: 'DESC',
    },
    skip: (page - 1) * limit,
    take: limit,
  });

  response.status(200).json({
    page,
    limit,
    total,
    items,
  });
});

imagesRouter.get('/images/:id', async (request, response) => {
  const repository = getRepository();

  if (!repository) {
    response.status(503).json({ message: 'Database unavailable' });
    return;
  }

  const image = await repository.findOne({ where: { id: request.params.id } });

  if (!image) {
    response.status(404).json({ message: 'Image not found' });
    return;
  }

  response.status(200).json(image);
});

imagesRouter.post('/images/:id/reprocess', async (request, response) => {
  const repository = getRepository();

  if (!repository) {
    response.status(503).json({ message: 'Database unavailable' });
    return;
  }

  const image = await repository.findOne({ where: { id: request.params.id } });

  if (!image) {
    response.status(404).json({ message: 'Image not found' });
    return;
  }

  await repository.update(
    { id: image.id },
    {
      status: ImageStatus.PENDING,
      rejectionReasons: [],
      errorMessage: null,
      processedAt: null,
    }
  );

  imageQueue.enqueue(image.id);

  response.status(202).json({
    id: image.id,
    status: ImageStatus.PENDING,
    message: 'Image queued for reprocessing',
  });
});

imagesRouter.delete('/images/:id', async (request, response) => {
  const repository = getRepository();

  if (!repository) {
    response.status(503).json({ message: 'Database unavailable' });
    return;
  }

  const image = await repository.findOne({ where: { id: request.params.id } });

  if (!image) {
    response.status(404).json({ message: 'Image not found' });
    return;
  }

  await Promise.allSettled([
    deleteObject(image.originalKey),
    ...(image.processedKey ? [deleteObject(image.processedKey)] : []),
  ]);

  await repository.delete({ id: image.id });

  response.status(204).send();
});

export { imagesRouter };
