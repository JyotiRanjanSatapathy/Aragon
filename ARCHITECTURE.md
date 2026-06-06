# Architecture — Aragon Image Validation System

How the system is designed, the request/processing flow, and the engineering
tradeoffs taken.

---

## 1. System overview

Two repositories:

- **Aragon** — Node.js + Express + TypeScript REST API. Validates and processes
  images asynchronously. PostgreSQL (TypeORM) for metadata, S3 for files.
- **Aragon_UI** — React + Vite frontend. Uploads images and polls for results.

```mermaid
flowchart LR
    subgraph Browser["Aragon_UI (React + Vite)"]
        U[User] --> DZ[UploadDropzone]
        DZ --> VC[validateFile - client pre-check]
        VC --> API[uploadApi.ts]
    end

    API -- "POST /api/images (multipart)" --> EX[Express app.ts]
    API -- "poll GET /api/images/:id" --> EX

    subgraph Backend["Aragon (Node + Express + TS)"]
        EX --> R[images router]
        R -- save metadata --> PG[(PostgreSQL / TypeORM)]
        R -- put original --> S3[(S3 private bucket)]
        R -- enqueue id --> Q[In-memory ImageProcessorQueue]
        Q --> W[Worker: validateAndProcessImage]
        W -- download original --> S3
        W -- "sharp: normalize / blur / dHash" --> W
        W -. optional .-> RK[AWS Rekognition - faces]
        W -- update status + metrics --> PG
        W -- put processed / delete rejected --> S3
    end
```

---

## 2. Upload + processing flow

1. **Client pre-check** — `validateFile` rejects obviously bad files (format,
   size) before any network call.
2. **Upload** — `POST /api/images` (multipart). The route sniffs the real MIME
   type from magic bytes, writes an `images` row as `pending`, stores the original
   in S3, enqueues the id, and returns `202`.
3. **Async worker** — `ImageProcessorQueue` pulls the id (bounded concurrency),
   marks `processing`, downloads the original, then runs validations with `sharp`:
   - size + resolution thresholds
   - blur score (Laplacian variance)
   - perceptual hash (dHash) similarity vs recent accepted images
   - optional face checks via AWS Rekognition (count + min face area)
4. **Persist** — On pass: normalized image is written to S3, row becomes
   `accepted`. On fail: row becomes `rejected` with reason codes and the original
   is deleted. On crash: row becomes `failed` with an error message.
5. **Poll** — UI polls `GET /api/images/:id` until a terminal status.

### Status lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> processing
    processing --> accepted
    processing --> rejected
    processing --> failed
    accepted --> [*]
    rejected --> [*]
    failed --> [*]
```

---

## 3. Data model

```mermaid
erDiagram
    USER ||--o{ IMAGE_ASSET : owns
    USER {
      uuid id PK
      varchar email
      varchar name
    }
    IMAGE_ASSET {
      uuid id PK
      uuid userId FK
      varchar originalKey
      varchar processedKey
      enum status
      enum format
      int width
      int height
      varchar pHash
      float blurScore
      text_array rejectionReasons
    }
```

`userId` is nullable (`ON DELETE SET NULL`) so uploads work with or without auth.
Indexes: `(status, createdAt)` for listing, `pHash` for similarity scans,
`userId` for per-user queries.

---

## 4. Tradeoffs

| Decision | Benefit | Cost / when it breaks | Future move |
| --- | --- | --- | --- |
| **In-memory queue** | Zero infra, simple | Jobs lost on restart; single instance only | BullMQ / SQS (Redis already present) |
| **Async + poll** (202 then `GET /:id`) | Fast response, heavy work off request path | UI polling complexity + latency | WebSocket / SSE push |
| **Linear similarity scan** over recent accepted rows | Easy, no extra deps | O(n) per upload; won't scale to millions | pgvector / dedicated hash index |
| **Rekognition optional** (`AWS_REKOGNITION_ENABLED`) | Free-tier / local friendly | Face rules skipped when off | Always-on in prod |
| **`synchronize: true`** | No migrations in dev | Schema drift risk in prod | TypeORM migrations |
| **Private S3 + SDK access only** | Secure (no public bucket) | Can't use `<img src>` directly | Pre-signed URLs |
| **Client + server validation** | Fast UX + trustworthy enforcement | Duplicated rules (10 MB UI vs 15 MB server) | Share limits via a config endpoint |
| **Magic-byte MIME sniffing** | Resists spoofed extensions/content-type | Small per-request CPU | — |
| **Mongo removed; Redis optional** | Fewer hard deps to boot | Redis URL built but unused today | Wire Redis when queue moves to BullMQ |

---

## 5. Security posture

- Bucket is **private**; all access is signed via the AWS SDK. Server-side
  encryption (`AES256`) on upload.
- Upload limits enforced server-side by multer (`MAX_UPLOAD_BYTES`, single file).
- Real format verified by magic bytes, not the client-sent content type.
- Secrets (`JWT_SECRET`, S3 creds) are required at boot and fail fast if missing.
- Postgres connects over SSL for managed providers.

---

## 6. Scaling notes

- Replace the in-memory queue with a durable broker (BullMQ on the existing Redis,
  or SQS) and run workers separately from the API.
- Move similarity matching to an indexed structure (pgvector / BK-tree).
- Serve accepted images via short-lived pre-signed URLs instead of proxying.
- Switch `synchronize` off and adopt migrations before production.
