import { Repository } from 'typeorm';

import { config } from '../../config/env';
import { ImageAsset, ImageFormat, ImageStatus } from '../../db/entities/ImageAsset';
import { detectFaces } from '../../services/faceDetection';
import {
  computeBlurScore,
  computeDHash,
  getMimeTypeFromFormat,
  getProcessedFormat,
  hammingDistance,
  normalizeImage,
  readImageDimensions,
} from './imageUtils';
import type { ValidationResult } from './types';

async function isSimilarToExisting(
  repository: Repository<ImageAsset>,
  candidateHash: string,
  imageId: string
): Promise<boolean> {
  const candidates = await repository.find({
    where: {
      status: ImageStatus.ACCEPTED,
    },
    order: {
      createdAt: 'DESC',
    },
    take: config.SIMILARITY_CANDIDATE_LIMIT,
    select: {
      id: true,
      pHash: true,
      createdAt: true,
    },
  });

  for (const existing of candidates) {
    if (!existing.pHash || existing.id === imageId) {
      continue;
    }

    if (hammingDistance(candidateHash, existing.pHash) <= config.SIMILARITY_HAMMING_THRESHOLD) {
      return true;
    }
  }

  return false;
}

export async function validateAndProcessImage(params: {
  repository: Repository<ImageAsset>;
  image: ImageAsset;
  originalBuffer: Buffer;
}): Promise<ValidationResult> {
  const reasons: string[] = [];

  const normalized = await normalizeImage(params.originalBuffer);
  const dimensions = await readImageDimensions(normalized);
  const blurScore = await computeBlurScore(normalized);
  const pHash = await computeDHash(normalized);

  if (params.originalBuffer.byteLength < config.MIN_UPLOAD_BYTES) {
    reasons.push('file_too_small');
  }

  if (dimensions.width < config.MIN_IMAGE_WIDTH || dimensions.height < config.MIN_IMAGE_HEIGHT) {
    reasons.push('resolution_too_small');
  }

  if (blurScore < config.MIN_BLUR_SCORE) {
    reasons.push('image_too_blurry');
  }

  const isSimilar = await isSimilarToExisting(params.repository, pHash, params.image.id);

  if (isSimilar) {
    reasons.push('image_too_similar_to_existing');
  }

  let faceCount: number | null = null;
  let minFaceAreaRatio: number | null = null;

  if (config.AWS_REKOGNITION_ENABLED) {
    const faceMetrics = await detectFaces(normalized);
    faceCount = faceMetrics.faceCount;
    minFaceAreaRatio = faceMetrics.minFaceAreaRatio;

    if (faceMetrics.faceCount > 1) {
      reasons.push('multiple_faces_detected');
    }

    if (faceMetrics.faceCount === 0) {
      reasons.push('no_face_detected');
    }

    if (
      faceMetrics.faceCount > 0 &&
      faceMetrics.minFaceAreaRatio < config.MIN_FACE_AREA_RATIO
    ) {
      reasons.push('face_too_small');
    }
  }

  const processedFormat = getProcessedFormat();

  return {
    accepted: reasons.length === 0,
    reasons,
    width: dimensions.width,
    height: dimensions.height,
    blurScore,
    pHash,
    faceCount,
    minFaceAreaRatio,
    processedBuffer: normalized,
    processedFormat,
    processedMimeType: getMimeTypeFromFormat(processedFormat),
  };
}
