import sharp from 'sharp';

import { config } from '../../config/env';
import { ImageFormat } from '../../db/entities/ImageAsset';
import type { AcceptedMimeType } from './types';
import { MIME_TO_FORMAT } from './types';

export function getProcessedFormat(): ImageFormat {
  if (config.PROCESSED_IMAGE_FORMAT === 'png') {
    return ImageFormat.PNG;
  }

  return ImageFormat.JPEG;
}

export function getMimeTypeFromFormat(format: ImageFormat): string {
  if (format === ImageFormat.PNG) {
    return 'image/png';
  }

  return 'image/jpeg';
}

export async function detectMimeType(buffer: Buffer): Promise<AcceptedMimeType | null> {
  if (buffer.length < 12) {
    return null;
  }

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

  if (isJpeg) {
    return 'image/jpeg';
  }

  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  if (isPng) {
    return 'image/png';
  }

  const brand = buffer.subarray(8, 12).toString('ascii');
  const isHeicContainer = brand === 'ftyp' || buffer.subarray(4, 8).toString('ascii') === 'ftyp';

  if (isHeicContainer) {
    const brandString = buffer.subarray(8, 20).toString('ascii').toLowerCase();

    if (brandString.includes('heic') || brandString.includes('heif') || brandString.includes('mif1')) {
      return 'image/heic';
    }
  }

  return null;
}

export function mapMimeTypeToFormat(mimeType: AcceptedMimeType): ImageFormat {
  return MIME_TO_FORMAT[mimeType];
}

export async function readImageDimensions(buffer: Buffer): Promise<{ width: number; height: number }> {
  const metadata = await sharp(buffer, { failOn: 'error' }).metadata();

  return {
    width: metadata.width ?? 0,
    height: metadata.height ?? 0,
  };
}

export async function computeDHash(buffer: Buffer): Promise<string> {
  const raw = await sharp(buffer)
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer();

  const bits: number[] = [];

  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const left = raw[row * 9 + col];
      const right = raw[row * 9 + col + 1];
      bits.push(left > right ? 1 : 0);
    }
  }

  return bits
    .join('')
    .match(/.{1,4}/g)
    ?.map((group) => Number.parseInt(group, 2).toString(16))
    .join('') ?? '';
}

export function hammingDistance(hashA: string, hashB: string): number {
  const maxLength = Math.max(hashA.length, hashB.length);
  let distance = 0;

  for (let index = 0; index < maxLength; index += 1) {
    const nibbleA = Number.parseInt(hashA[index] ?? '0', 16);
    const nibbleB = Number.parseInt(hashB[index] ?? '0', 16);
    let xor = nibbleA ^ nibbleB;

    while (xor > 0) {
      distance += xor & 1;
      xor >>= 1;
    }
  }

  return distance;
}

export async function computeBlurScore(buffer: Buffer): Promise<number> {
  // Resize to a fixed width so the score is independent of the image's
  // resolution, then compute the variance of the Laplacian on the raw
  // grayscale pixels using signed math (avoids uint8 clamping that
  // `sharp.convolve` would otherwise apply, which discards half the signal).
  const width = 512;
  const { data, info } = await sharp(buffer)
    .grayscale()
    .resize(width, null, { fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;

  if (w < 3 || h < 3) {
    return 0;
  }

  const responses: number[] = [];

  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const center = data[y * w + x];
      const top = data[(y - 1) * w + x];
      const bottom = data[(y + 1) * w + x];
      const left = data[y * w + x - 1];
      const right = data[y * w + x + 1];

      responses.push(top + bottom + left + right - 4 * center);
    }
  }

  let mean = 0;
  for (const value of responses) {
    mean += value;
  }
  mean /= responses.length;

  let variance = 0;
  for (const value of responses) {
    const delta = value - mean;
    variance += delta * delta;
  }
  variance /= responses.length;

  return variance;
}

export async function normalizeImage(buffer: Buffer): Promise<Buffer> {
  const processedFormat = getProcessedFormat();

  if (processedFormat === ImageFormat.PNG) {
    return sharp(buffer)
      .rotate()
      .png({ quality: 95, effort: 7 })
      .toBuffer();
  }

  return sharp(buffer)
    .rotate()
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer();
}
