import { ImageFormat } from '../../db/entities/ImageAsset';

export type AcceptedMimeType = 'image/jpeg' | 'image/png' | 'image/heic' | 'image/heif';

export const ACCEPTED_MIME_TYPES: ReadonlySet<AcceptedMimeType> = new Set([
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
]);

export const MIME_TO_FORMAT: Record<AcceptedMimeType, ImageFormat> = {
  'image/jpeg': ImageFormat.JPEG,
  'image/png': ImageFormat.PNG,
  'image/heic': ImageFormat.HEIC,
  'image/heif': ImageFormat.HEIC,
};

export type ValidationResult = {
  accepted: boolean;
  reasons: string[];
  width: number;
  height: number;
  blurScore: number;
  pHash: string;
  faceCount: number | null;
  minFaceAreaRatio: number | null;
  processedBuffer: Buffer;
  processedMimeType: string;
  processedFormat: ImageFormat;
};
