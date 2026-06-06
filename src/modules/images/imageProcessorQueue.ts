import { Repository } from 'typeorm';

import { appDataSource } from '../../db/dataSource';
import { ImageAsset, ImageStatus } from '../../db/entities/ImageAsset';
import { deleteObject, downloadObject, uploadObject } from '../../services/s3Storage';
import { logger } from '../../utils/logger';
import { validateAndProcessImage } from './imageValidation';

function processedKey(imageId: string, extension: string): string {
  return `images/processed/${imageId}.${extension}`;
}

export class ImageProcessorQueue {
  private queue: string[] = [];

  private inFlight = 0;

  private readonly concurrency: number;

  constructor(concurrency: number) {
    this.concurrency = Math.max(1, concurrency);
  }

  enqueue(imageId: string): void {
    this.queue.push(imageId);
    this.pump();
  }

  private pump(): void {
    while (this.inFlight < this.concurrency && this.queue.length > 0) {
      const nextImageId = this.queue.shift();

      if (!nextImageId) {
        return;
      }

      this.inFlight += 1;

      void this.processOne(nextImageId)
        .catch((error: unknown) => {
          logger.error('Image processing crashed', { imageId: nextImageId, error });
        })
        .finally(() => {
          this.inFlight -= 1;
          this.pump();
        });
    }
  }

  private async processOne(imageId: string): Promise<void> {
    if (!appDataSource.isInitialized) {
      return;
    }

    const repository = appDataSource.getRepository(ImageAsset);
    const image = await repository.findOne({ where: { id: imageId } });

    if (!image) {
      return;
    }

    await repository.update(
      { id: imageId },
      {
        status: ImageStatus.PROCESSING,
        errorMessage: null,
      }
    );

    logger.info('Processing started', { imageId });
    const startedAt = Date.now();

    try {
      const originalBuffer = await downloadObject(image.originalKey);
      const validation = await validateAndProcessImage({
        repository: repository as Repository<ImageAsset>,
        image,
        originalBuffer,
      });

      const processedObjectKey = processedKey(image.id, validation.processedFormat);

      if (validation.accepted) {
        await uploadObject({
          key: processedObjectKey,
          body: validation.processedBuffer,
          contentType: validation.processedMimeType,
        });
      }

      await repository.update(
        { id: image.id },
        {
          status: validation.accepted ? ImageStatus.ACCEPTED : ImageStatus.REJECTED,
          processedKey: validation.accepted ? processedObjectKey : null,
          width: validation.width,
          height: validation.height,
          blurScore: validation.blurScore,
          pHash: validation.pHash,
          faceCount: validation.faceCount,
          minFaceAreaRatio: validation.minFaceAreaRatio,
          rejectionReasons: validation.reasons,
          processedAt: new Date(),
          errorMessage: null,
        }
      );

      if (!validation.accepted) {
        await deleteObject(image.originalKey);
      }

      logger.info('Processing finished', {
        imageId: image.id,
        status: validation.accepted ? ImageStatus.ACCEPTED : ImageStatus.REJECTED,
        durationMs: Date.now() - startedAt,
        blurScore: validation.blurScore,
        faceCount: validation.faceCount,
        reasons: validation.reasons,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      await repository.update(
        { id: image.id },
        {
          status: ImageStatus.FAILED,
          errorMessage,
          processedAt: new Date(),
        }
      );

      logger.error('Processing failed', {
        imageId: image.id,
        durationMs: Date.now() - startedAt,
        error,
      });
    }
  }
}
