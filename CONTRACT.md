# API Contract — Aragon Image Validation API

Single source of truth for wiring the **Aragon_UI** frontend to the **Aragon**
backend. Describes every endpoint, request/response shapes, status codes, and the
asynchronous validation lifecycle.

---

## 1. Conventions

| Item | Value |
| --- | --- |
| Base URL (local) | `http://localhost:3000/api` (backend `PORT`, default `8080`) |
| Response content type | `application/json` (except `204`) |
| Upload encoding | `multipart/form-data` (field name: `image`) |
| IDs | UUID strings |
| Timestamps | ISO‑8601 UTC strings |
| Auth | Optional JWT bearer — currently **not enforced** on image routes |

### Authentication

If an `Authorization: Bearer <jwt>` header is present, the token's `sub` claim is
stored as the image's `userId`, linking the upload to a user. Requests without a
token still succeed and store `userId = null`. `JWT_SECRET` must match the issuer.

### CORS

The API enables permissive CORS so a browser app on a different origin (e.g. Vite
on `http://localhost:5173`) can call it directly.

---

## 2. Image lifecycle (read this first)

Uploads are processed **asynchronously**. `POST /images` returns immediately with
`202 Accepted` and a `pending` status. A background worker validates and processes
the file. The frontend must **poll** `GET /images/:id` until a terminal state.

```
pending ──► processing ──►  accepted   (terminal, processedKey set)
                       ├──► rejected   (terminal, rejectionReasons set)
                       └──► failed     (terminal, errorMessage set)
```

| Status | Meaning | Frontend action |
| --- | --- | --- |
| `pending` | Queued, not started | keep polling |
| `processing` | Worker is validating | keep polling |
| `accepted` | Passed all rules | show success |
| `rejected` | Failed one or more rules | show `rejectionReasons` |
| `failed` | Unexpected processing error | show `errorMessage` |

---

## 3. The `ImageAsset` object

Returned by `GET /images` and `GET /images/:id`.

```jsonc
{
  "id": "0e3f...uuid",
  "userId": null,
  "originalKey": "images/original/0e3f...uuid",
  "processedKey": "images/processed/0e3f...uuid.jpeg", // null until accepted
  "originalFilename": "portrait.jpg",
  "mimeType": "image/jpeg",
  "format": "jpeg",                 // "jpeg" | "png" | "heic"
  "sizeBytes": "204812",            // string (bigint)
  "width": 1024,                    // null until processed
  "height": 1024,                   // null until processed
  "status": "accepted",             // see lifecycle table
  "pHash": "9f3c...",               // perceptual hash, null until processed
  "blurScore": 42.7,                // null until processed
  "faceCount": 1,                   // null unless face detection enabled
  "minFaceAreaRatio": 0.21,         // null unless face detection enabled
  "rejectionReasons": [],           // string[] reason codes (see §5)
  "errorMessage": null,             // set only when status = "failed"
  "processedAt": "2026-06-06T08:00:00.000Z", // null until processed
  "createdAt": "2026-06-06T07:59:58.000Z",
  "updatedAt": "2026-06-06T08:00:00.000Z"
}
```

---

## 4. Endpoints

### 4.1 `GET /health`

Liveness probe.

- **200 OK** → `{ "status": "ok" }`

---

### 4.2 `POST /images` — upload an image

Upload a single image for asynchronous validation.

**Request** — `multipart/form-data`

| Field | Type | Notes |
| --- | --- | --- |
| `image` | file | required, single file. Max size = `MAX_UPLOAD_BYTES` (default 15 MB). JPG / PNG / HEIC only. |

```ts
const body = new FormData()
body.append('image', file)
await fetch(`${API_URL}/images`, { method: 'POST', body })
```

**Responses**

- **202 Accepted** — queued

```json
{
  "id": "0e3f...uuid",
  "status": "pending",
  "message": "Image accepted for asynchronous validation"
}
```

- **400 Bad Request** — no file → `{ "message": "image file is required" }`
- **400 Bad Request** — unsupported/undetectable format (magic-byte sniffed server-side) → `{ "message": "Only JPG, PNG, and HEIC are supported" }`
- **400 Bad Request** — too large (multer) → `{ "message": "File exceeds maximum size limit" }`
- **503 Service Unavailable** — DB not ready → `{ "message": "Database unavailable" }`

> After a 202, poll `GET /images/:id` until `status` is `accepted`, `rejected`, or `failed`.

---

### 4.3 `GET /images` — list images (paginated)

**Query params**

| Param | Type | Default | Notes |
| --- | --- | --- | --- |
| `page` | int ≥ 1 | `1` | |
| `limit` | int 1–100 | `20` | capped at 100 |

**200 OK**

```json
{
  "page": 1,
  "limit": 20,
  "total": 42,
  "items": [ /* ImageAsset[] newest first */ ]
}
```

---

### 4.4 `GET /images/:id` — fetch one image (poll target)

- **200 OK** — full `ImageAsset` (see §3)
- **404 Not Found** — `{ "message": "Image not found" }`

---

### 4.5 `POST /images/:id/reprocess` — re-run validation

Resets to `pending` and re-enqueues.

- **202 Accepted**

```json
{
  "id": "0e3f...uuid",
  "status": "pending",
  "message": "Image queued for reprocessing"
}
```

- **404 Not Found** — `{ "message": "Image not found" }`

---

### 4.6 `DELETE /images/:id` — delete image + S3 objects

Removes the DB row and any S3 objects (original + processed).

- **204 No Content** — empty body
- **404 Not Found** — `{ "message": "Image not found" }`

---

## 5. Rejection reason codes

`rejectionReasons` is an array of machine codes. Map them to user-facing copy:

| Code | Suggested message |
| --- | --- |
| `file_too_small` | Image file is too small. |
| `resolution_too_small` | Image resolution is too low. |
| `image_too_blurry` | Image is too blurry. |
| `image_too_similar_to_existing` | A very similar image already exists. |
| `multiple_faces_detected` | Multiple faces detected. |
| `no_face_detected` | No face detected. |
| `face_too_small` | The detected face is too small. |

> Face-related codes only appear when `AWS_REKOGNITION_ENABLED=true` on the backend.

---

## 6. Recommended frontend flow

```
1. validateFile(file)            // client-side pre-check (format, size)
2. POST /images (FormData)       // -> { id, status: "pending" }
3. poll GET /images/:id          // every ~1.2s, with a timeout
   until status ∈ {accepted, rejected, failed}
4. accepted  -> show success
   rejected  -> map rejectionReasons[0] via §5 table
   failed    -> show errorMessage / generic error
```

Reference implementation: `Aragon_UI/src/services/uploadApi.ts`
(`uploadImage`, `getImage`, `pollImageStatus`).
