# Aragon Image Validation API

REST API for uploading and validating user images at scale.

## Tech stack

- Node.js + Express + TypeScript
- PostgreSQL with TypeORM entities
- S3-compatible object storage (AWS S3, MinIO, DigitalOcean Spaces)
- Async image validation worker queue
- Sharp for format normalization, blur scoring, and perceptual hashing
- Optional AWS Rekognition for face-size and multi-face checks

## Features implemented

- `POST /api/images` upload endpoint with secure multipart handling
- Async processing states: `pending`, `processing`, `accepted`, `rejected`, `failed`
- Metadata persisted in PostgreSQL (`images` table via TypeORM)
- Original and processed objects stored in S3-compatible storage
- Validation rules:
  - Reject too small file size
  - Reject unsupported formats (supports JPG, PNG, HEIC)
  - Reject too-small resolution
  - Reject images similar to existing accepted images (dHash + Hamming distance)
  - Reject blurry images (Laplacian-based blur score)
  - Reject multiple faces and too-small faces (when Rekognition enabled)
- CRUD-style endpoints for list/get/delete plus reprocessing

## API endpoints

- `GET /api/health`
- `POST /api/images` (multipart field: `image`)
- `GET /api/images?page=1&limit=20`
- `GET /api/images/:id`
- `POST /api/images/:id/reprocess`
- `DELETE /api/images/:id`

## Quick start

```bash
npm install
cp .env.example .env
npm run dev
```

## Required environment variables

Set these in `.env`:

- `PORT`, `JWT_SECRET`
- `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`
- `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`
- `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (bucket must be **private**)
- Optional for local MinIO/Spaces: `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`

Validation tuning:

- `MAX_UPLOAD_BYTES`, `MIN_UPLOAD_BYTES`
- `MIN_IMAGE_WIDTH`, `MIN_IMAGE_HEIGHT`
- `MIN_BLUR_SCORE`
- `SIMILARITY_HAMMING_THRESHOLD`, `SIMILARITY_CANDIDATE_LIMIT`
- `MIN_FACE_AREA_RATIO`, `IMAGE_WORKER_CONCURRENCY`
- `PROCESSED_IMAGE_FORMAT` (`jpeg` or `png`)

Face detection:

- `AWS_REKOGNITION_ENABLED=true` to enforce face rules using AWS Rekognition

## Notes for production

- Current setup uses `synchronize: true` for faster development. Use migrations and set synchronize off in production.
- For very high throughput, replace in-memory queue with SQS/BullMQ workers.