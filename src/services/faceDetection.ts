import {
  DetectFacesCommand,
  RekognitionClient,
  type FaceDetail,
} from '@aws-sdk/client-rekognition';

import { config } from '../config/env';

const rekognitionClient = new RekognitionClient({
  region: config.S3_REGION,
  credentials: {
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
  },
});

export type FaceMetrics = {
  faceCount: number;
  minFaceAreaRatio: number;
};

function toFaceAreaRatio(detail: FaceDetail): number {
  const width = detail.BoundingBox?.Width ?? 0;
  const height = detail.BoundingBox?.Height ?? 0;
  return width * height;
}

export async function detectFaces(imageBytes: Buffer): Promise<FaceMetrics> {
  const response = await rekognitionClient.send(
    new DetectFacesCommand({
      Image: { Bytes: imageBytes },
      Attributes: ['DEFAULT'],
    })
  );

  const faceDetails = response.FaceDetails ?? [];

  if (faceDetails.length === 0) {
    return {
      faceCount: 0,
      minFaceAreaRatio: 0,
    };
  }

  const minFaceAreaRatio = faceDetails
    .map((detail) => toFaceAreaRatio(detail))
    .reduce((smallest, current) => Math.min(smallest, current), Number.MAX_VALUE);

  return {
    faceCount: faceDetails.length,
    minFaceAreaRatio,
  };
}
