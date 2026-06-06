# Aragon — Architecture Diagrams & Design Decisions (Miro Pack)

A presentation-ready pack of diagrams + talking points for a whiteboard review.
Every diagram below is **Mermaid**, which Miro imports natively:

> **Import into Miro:** `+` (Create) → **Diagram / Mermaid** → paste a single
> ` ```mermaid ` block → **Insert**. Do one diagram per board frame so each gets
> its own canvas you can annotate with sticky notes.

Reading order for a review: **§1 HLD (today)** → **§2 HLD (target at scale)** →
**§3 Auth LLD** → **§4 Private S3 + CDN LLD** → **§5 Redis usage** →
**§6 Upload/processing LLD** → **§7 Decisions & tradeoffs** → **§8 Scaling stages**.

---

## 1. HLD — System today (MVP)

What exists now: a React client, a single Express API, Postgres for metadata,
a **private** S3 bucket for bytes, and an **in-process** worker queue.

```mermaid
flowchart LR
    U[User Browser]

    subgraph FE["Aragon_UI · React + Vite"]
        DZ[Upload Dropzone] --> PV[Client pre-validate<br/>format · size]
        PV --> SDKc[uploadApi.ts]
    end

    U --> DZ

    subgraph API["Aragon · Express + TS · single instance"]
        RT[images router]
        Q[In-memory queue<br/>bounded concurrency]
        WK[Worker · sharp<br/>blur · dHash · faces]
    end

    SDKc -- "POST /api/images (multipart)" --> RT
    SDKc -- "poll GET /api/images/:id" --> RT

    RT -- metadata --> PG[(PostgreSQL)]
    RT -- put original --> S3[(S3 private bucket)]
    RT -- enqueue id --> Q
    Q --> WK
    WK -- download original --> S3
    WK -. optional .-> RK[AWS Rekognition<br/>face count]
    WK -- status + metrics --> PG
    WK -- put processed / delete rejected --> S3
```

**Talking points**
- One deployable; simplest thing that works. Heavy CPU work (sharp, hashing) is
  pushed **off the request path** via an async queue → fast `202` response.
- S3 is private from day one — no public objects, ever.
- Limits: queue is in-memory (lost on restart, can't scale horizontally), and
  similarity is a linear scan. Both are deliberate MVP tradeoffs (see §7).

---

## 2. HLD — Target architecture at scale

The same flow, hardened: stateless API behind a load balancer, a **durable**
queue (BullMQ on Redis / SQS), separate worker fleet, Redis for cache + sessions,
and **CloudFront CDN** in front of the private bucket for global, low-latency reads.

```mermaid
flowchart LR
    U[Users · global]

    U --> CF[CloudFront CDN<br/>edge POPs worldwide]

    subgraph Edge["Edge / Delivery"]
        CF -- cache miss (OAC) --> S3[(S3 private bucket<br/>no public access)]
        CF -- cache hit --> U
    end

    U --> ALB[Load Balancer / API Gateway]

    subgraph APIfleet["Stateless API fleet (N replicas)"]
        A1[Express API]
        A2[Express API]
    end
    ALB --> A1
    ALB --> A2

    A1 --- RDS[(PostgreSQL<br/>primary + read replicas)]
    A2 --- RDS
    A1 --- REDIS[(Redis<br/>cache · sessions · rate-limit)]
    A2 --- REDIS

    A1 -- enqueue job --> MQ[[Durable queue<br/>BullMQ / SQS]]
    A2 -- enqueue job --> MQ

    subgraph Workers["Worker fleet (autoscaled)"]
        W1[Image worker]
        W2[Image worker]
    end
    MQ --> W1
    MQ --> W2
    W1 --- S3
    W2 --- S3
    W1 -. faces .-> RK[Rekognition]
    W1 -- status --> RDS
    W1 -- invalidate/prime --> REDIS

    U -. "presigned/signed read" .-> CF
```

**Talking points**
- **Stateless API** → scale horizontally behind the LB; no node holds state, so
  any replica can serve any request. State lives in Postgres / Redis / S3.
- **Durable queue + worker fleet** → jobs survive restarts; workers autoscale on
  queue depth independently of API traffic (CPU-bound vs IO-bound separation).
- **CDN in front of private S3** → bytes are served from the edge near the user,
  origin stays private (CloudFront **Origin Access Control**, bucket policy denies
  everyone except the distribution).

---

## 3. Auth — LLD (passwordless magic-link + JWT)

The codebase already carries the building blocks (`JWT_SECRET`, `JWT_TTL_DAYS`,
`MAGIC_LINK_TTL_MIN`, `AGENT_URL`, Meta/crypto keys). Target flow:

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant FE as Aragon_UI
    participant API as Auth API
    participant R as Redis
    participant M as Mail/Meta
    participant DB as Postgres (users)

    U->>FE: enter email
    FE->>API: POST /auth/magic-link {email}
    API->>R: store token hash → email (TTL = MAGIC_LINK_TTL_MIN)
    API->>M: send link ?token=...
    M-->>U: email with magic link
    U->>FE: click link (token)
    FE->>API: POST /auth/verify {token}
    API->>R: lookup + delete token (one-time use)
    API->>DB: upsert user by email
    API-->>FE: Set JWT (sub=userId, exp=JWT_TTL_DAYS)
    Note over FE,API: JWT in httpOnly cookie or Authorization header

    U->>FE: upload image
    FE->>API: POST /api/images (Bearer JWT)
    API->>API: authMiddleware verifies JWT → req.userId
    API->>DB: insert image row with userId
```

**Talking points / decisions**
- **Passwordless**: no password storage, smaller attack surface. Token is single
  use and short-lived, held in **Redis with TTL** (auto-expiry, no cleanup job).
- **Store only the token hash** in Redis, not the raw token — leak-resistant.
- JWT carries `sub = userId`; `authMiddleware` already reads the `sub` claim and
  the images route stamps `userId` onto each upload (`ON DELETE SET NULL`).
- At scale, JWT verification is **stateless** (no DB hit per request); Redis is
  only touched for revocation lists / rate limits.

---

## 4. Private S3 + CDN — LLD (no public bucket, served globally)

Goal: users see their images fast worldwide, but **the bucket is never public**
and a user can only read **their own** assets.

```mermaid
flowchart TB
    subgraph Client
        B[Browser &lt;img src&gt;]
    end

    subgraph App["API"]
        AUTH[authMiddleware<br/>JWT → userId]
        OWN[Ownership check<br/>image.userId == req.userId]
        SIGN[Issue signed URL<br/>CloudFront signed URL / cookie<br/>or S3 presigned GET]
    end

    subgraph Delivery
        CF[CloudFront<br/>OAC + signed URLs]
        S3[(S3 private bucket<br/>Block Public Access ON<br/>SSE-AES256)]
    end

    B -- "GET /api/images/:id/url (JWT)" --> AUTH
    AUTH --> OWN
    OWN --> SIGN
    SIGN -- "short-lived signed URL" --> B
    B -- "GET signed URL" --> CF
    CF -- "OAC, cache miss" --> S3
    S3 -- bytes --> CF
    CF -- "cached at edge" --> B
```

**Decision ladder (why this shape):**

| Option | Verdict | Why |
| --- | --- | --- |
| Public bucket + `<img src>` | ✗ | No access control; anyone with the URL reads it. |
| API proxies bytes | ✗ at scale | Every read burns API CPU/bandwidth; no edge caching. |
| **S3 presigned GET** | ✓ MVP | Time-boxed, per-object, SDK-signed; works today. |
| **CloudFront + OAC + signed URLs/cookies** | ✓ target | Edge-cached globally, origin stays private, ownership enforced before a URL is issued. |

**Talking points**
- The API is the **policy decision point**: it checks JWT + ownership, then mints
  a **short-lived signed URL** (minutes). The bucket policy denies all principals
  except the CloudFront distribution (OAC), so the only path to bytes is through
  a URL the API chose to sign.
- `Cache-Control` + per-user path prefixes (`users/{userId}/...`) keep edge caches
  correct; signed **cookies** let one auth cover many objects (a gallery).

---

## 5. Redis — where it earns its place

```mermaid
flowchart LR
    subgraph API
        RL[Rate limiter]
        SESS[Session / token store]
        CACHE[Hot metadata cache]
    end
    Q[[BullMQ jobs + state]]
    IDX[Similarity hash index<br/>recent pHashes]

    RL --> REDIS[(Redis)]
    SESS --> REDIS
    CACHE --> REDIS
    Q --> REDIS
    IDX --> REDIS
```

**Roles (each a separate decision):**
- **Durable job queue** (BullMQ) — replaces the in-memory queue; jobs survive
  restarts, retries + backoff for free, workers scale on queue depth.
- **Magic-link / token store** — TTL keys (§3); auto-expiry, one-time use.
- **Rate limiting** — per-IP / per-user upload caps at the edge of the API.
- **Hot metadata cache** — `GET /images/:id` status during polling is read-heavy;
  cache the row to spare Postgres (invalidate on status change).
- **Similarity acceleration** — keep recent accepted `pHash`es in Redis so the
  blur/dedupe scan doesn't hit Postgres linearly (interim before pgvector/BK-tree).

---

## 6. Upload + processing — LLD (current code path)

```mermaid
sequenceDiagram
    autonumber
    participant FE as Aragon_UI
    participant API as images router
    participant S3 as S3 (private)
    participant Q as ImageProcessorQueue
    participant WK as Worker
    participant DB as Postgres

    FE->>API: POST /api/images (multipart)
    API->>API: multer limit + magic-byte MIME sniff
    API->>DB: insert row status=pending
    API->>S3: put original (SSE-AES256)
    API->>Q: enqueue(imageId)
    API-->>FE: 202 {id, status:pending}

    loop until terminal
        FE->>API: GET /api/images/:id
        API->>DB: read status
        API-->>FE: status (+reasons when rejected)
    end

    Q->>WK: dequeue (bounded concurrency)
    WK->>DB: status=processing
    WK->>S3: download original
    WK->>WK: normalize (HEIC→JPEG/PNG)
    WK->>WK: blur = Laplacian variance @512px
    WK->>WK: dHash + hamming vs recent accepted
    opt AWS_REKOGNITION_ENABLED
        WK->>WK: DetectFaces → count + min area
    end
    alt all checks pass
        WK->>S3: put processed
        WK->>DB: status=accepted + metrics
    else any rule fails
        WK->>S3: delete original
        WK->>DB: status=rejected + reason codes
    end
```

**Rejection reason codes:** `file_too_small`, `resolution_too_small`,
`image_too_blurry`, `image_too_similar_to_existing`, `multiple_faces_detected`,
`no_face_detected`, `face_too_small`.

---

## 7. Key decisions & tradeoffs (the "why")

| Decision | Benefit | Cost / breaks when | Forward move |
| --- | --- | --- | --- |
| Async + `202` then poll | Fast response; CPU work off request path | Poll latency/chattiness | SSE / WebSocket push |
| In-memory queue (MVP) | Zero infra | Lost on restart; single node | **BullMQ on Redis / SQS** |
| Linear pHash scan | Simple, no deps | O(n) per upload | pgvector / BK-tree / Redis index |
| Private S3, SDK-only | Secure; no public objects | Can't `<img src>` directly | **Presigned → CloudFront signed URLs** |
| CDN in front of S3 | Global low latency; origin private | Cache invalidation care | OAC + per-user prefixes + signed cookies |
| Rekognition behind flag | Free-tier/local friendly | Face rules off by default | Always-on in prod |
| Magic-link + JWT | No passwords; stateless verify | Email deliverability | Add refresh tokens + revocation list |
| Blur = Laplacian variance @512 | Resolution-independent, cheap | Heuristic, not ML | ML quality model if needed |
| `synchronize:true` (dev) | No migrations early | Schema drift in prod | TypeORM migrations |

---

## 8. Scaling stages (roadmap on one frame)

```mermaid
flowchart TB
    S0["Stage 0 · MVP (today)<br/>1 API + in-memory queue<br/>Postgres + private S3"]
    S1["Stage 1 · Decouple<br/>Stateless API behind LB<br/>BullMQ on Redis · worker fleet"]
    S2["Stage 2 · Global reads<br/>CloudFront CDN + OAC<br/>signed URLs · per-user prefixes"]
    S3["Stage 3 · Data scale<br/>PG read replicas · Redis cache<br/>pgvector for similarity"]
    S4["Stage 4 · Hardening<br/>Auth: magic-link + JWT + revocation<br/>rate limits · autoscaling · observability"]

    S0 --> S1 --> S2 --> S3 --> S4
```

**Capacity levers, in the order you'd pull them**
1. **Throughput**: more workers (queue depth autoscaling) — independent of API.
2. **Read latency (global)**: CloudFront edge caching of processed images.
3. **DB load**: Redis hot cache for status polling + read replicas for listings.
4. **Similarity cost**: move pHash matching off the linear scan to an index.
5. **Safety**: per-user rate limits in Redis; JWT revocation list; WAF on the LB.

---

### Appendix — how the pieces map to the repo

| Concept | Where it lives today |
| --- | --- |
| Client pre-validation | `Aragon_UI/src/utils/validation.ts` |
| Upload + poll client | `Aragon_UI/src/services/uploadApi.ts` |
| Upload route + MIME sniff | `Aragon/src/routes/images.ts`, `imageUtils.ts` |
| Async queue + worker | `Aragon/src/modules/images/imageProcessorQueue.ts` |
| Validation rules | `Aragon/src/modules/images/imageValidation.ts` |
| Face detection | `Aragon/src/services/faceDetection.ts` (flag `AWS_REKOGNITION_ENABLED`) |
| S3 access (private) | `Aragon/src/services/s3Storage.ts` |
| Auth middleware / JWT | `Aragon/src/middleware/authMiddleware.ts`, `config/env.ts` |
| Redis connection (ready) | `Aragon/src/utils/connections/redis.ts` |
