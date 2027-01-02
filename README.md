# File Converter

NestJS backend for file conversion. HTTP kernel is **Fastify** (`@nestjs/platform-fastify`), not Express — use Fastify plugins and types (`NestFastifyApplication`, `app.register(...)`) in `src/main.ts`. Compression (`@fastify/compress`) and cookies (`@fastify/cookie`) are already registered.

## Scripts

```bash
npm run start:dev    # Development with hot reload
npm run start:prod   # Production (with OpenTelemetry)
npm run start:otel   # Build and start with OpenTelemetry and .env
npm run build        # Build
npm run lint         # Lint & fix
npm run test         # Unit tests
npm run test:e2e     # E2E tests
```

E2E need Postgres, Redis and MinIO running: `docker compose up -d`.

## Project Structure

```
src/
├── core/
│   ├── config/      # App configuration (env variables)
│   ├── database/    # TypeORM + PostgreSQL connection
│   ├── health/      # Health check endpoints
│   ├── redis/       # Redis client for rate-limit counters
│   └── app/         # Root module
├── database/        # TypeORM CLI data-source and migrations
├── modules/         # Feature modules
└── main.ts          # Entry point
```

## Database

PostgreSQL and TypeORM are already wired in. Use them for new modules — no extra setup.

- **Local Postgres:** `docker compose up -d` (image and credentials from `.env` / `.env.example`). Postgres, Redis and Mailpit listen on `127.0.0.1`: other computers cannot reach them
- **Connection:** `DatabaseModule` (`src/core/database`) is imported in `AppModule`
- **Entities:** any `*.entity.ts` under `src/` is auto-loaded
- **Repositories:** `TypeOrmModule.forFeature([YourEntity])` in a feature module, then `@InjectRepository(YourEntity)`
- **Transactions:** `@Transactional()` from `typeorm-transactional` (context is initialized in `main.ts`)
- **Schema:** migrations in `src/database/migrations/`. `POSTGRES_SYNCHRONIZE` is `false` by default — do not rely on auto-sync; with `NODE_ENV=production` the app does not start if it or `POSTGRES_LOGGING` is `true`
- **Timeouts:** `POSTGRES_CONNECT_TIMEOUT_MS` (5000, a free connection), `POSTGRES_STATEMENT_TIMEOUT_MS` (15000, one query), `POSTGRES_LOCK_TIMEOUT_MS` (5000, a locked row; less than the query), `POSTGRES_IDLE_TX_TIMEOUT_MS` (60000, an open transaction without queries). When one fires the answer is 503. Migrations at startup have only the connection timeout

```bash
npm run migration:generate -- src/database/migrations/CreateUsers   # Generate from entity changes (name in PascalCase: CreateX, AddYToX)
npm run migration:run        # Apply pending migrations
npm run migration:revert     # Roll back the last migration
npm run migration:show       # List applied / pending
```

CLI uses `src/database/data-source.ts`. At runtime, Nest uses the DataSource from `DatabaseModule`. If `POSTGRES_MIGRATIONS_RUN=true`, pending migrations also run on app start.

## HTTP limits and headers

- **Slow request:** `HTTP_REQUEST_TIMEOUT_MS` (120000, at least 60000) is the time to receive one request, then 408 and the connection is closed. Node checks every 30 s, so it may take that much longer. The work of the handler is not limited
- **Headers:** every answer has `X-Content-Type-Options: nosniff` and `Cache-Control: no-store` (a user photo: `private, max-age=300`); production adds `Strict-Transport-Security`

## Redis

Rate-limit counters live in Redis, so every app instance shares one limit.

- **Local Redis:** `docker compose up -d` also starts it on host port **6380** (`REDIS_URL=redis://localhost:6380`)
- **Client:** one ioredis client from the global `RedisModule` (`src/core/redis`), injected with `@Inject(REDIS_CLIENT)`
- **Outage:** the app does not start without Redis; while it is down, rate-limited routes answer 503 (fail closed) and `/health/ready` shows `redis: down`
- **e2e:** use Redis DB 1, flushed before every test

## RBAC

Roles, permissions and grants live in PostgreSQL; every process keeps a read-only snapshot and reloads it when `rbac_policy_state.version` changes.

- **First start:** the empty config is seeded (`rbac@manage`, `users@*`, roles `user` and `admin`); existing active users get `user`, new ones get it on activation
- **Permissions of a module** (`MODULE_PERMISSIONS`, now `transformations`) are added at the start when missing, on an existing database too: `admin` gets all actions, `user` the everyday ones. A permission that exists is never changed. Without the role `user` nothing is added and `/health/ready` shows `defaultRole: down`
- **First admin:** register and confirm a user, put its id into `RBAC_BOOTSTRAP_ADMIN_USER_ID`, restart. On every start, if no active user holds `rbac@manage`, this user (must be `active`) gets `admin`; otherwise a `warn` in the log, the app still starts
- **Outage:** while the snapshot cannot be loaded, protected routes answer 503 and `/health/ready` shows `rbac: down`
- **Admin API** (`rbac@manage`, Swagger tag `admin-rbac`): roles, permissions with actions, grants (`allActions: true` ↔ `actions: []`), user roles under `/admin/rbac/*`. Every write: lock the version row → change → at least one active user keeps `rbac@manage` (else 409 `rbac_last_manager`) → `version + 1`, one transaction; the next request of any process uses the new policy
- **Direct SQL** on RBAC tables is not supported unless it bumps `rbac_policy_state.version` in the same transaction

## Users

- **Routes** (Swagger tag `users`): `GET /users/:userId` returns the safe profile (`id`, `email`, `displayName`, `photoUrl`, `status`, `createdAt`, `updatedAt`), `GET /users/:userId/photo` the photo (WebP)
- **Access:** your own id needs `users@read`; someone else's also `users@read_any`, checked before the lookup (a missing id without it is 403, not 404). Reads are limited per user: `THROTTLE_USER_READ_OWN_LIMIT` (120) and `THROTTLE_USER_READ_FOREIGN_LIMIT` (60) per `THROTTLE_USER_READ_TTL`
- **Photos:** `users.photo_key` holds an opaque storage key, never a path or URL. `PhotoStorage` reads it; `USERS_PHOTO_STORAGE_DRIVER` selects a local folder (`local`, default: `USERS_PHOTO_DIR`, `./storage/photos`, git-ignored) or `s3` (see "S3 storage"). `photoUrl` points at the protected route and is built from `PUBLIC_API_BASE_URL` (https in production)
- **Photo folder in production:** before the first start mount the volume and create an empty file `.photo-storage` in its root (a different marker from `.result-storage`, so swapped volumes are not taken for each other). Without the marker the app logs `users_photo_storage_missing` and treats the storage as not mounted: uploads answer 503, deletion and photo cleanup jobs are tried 5 times, 1 minute apart, then `failed`, and the user stays `deleting`. Once the volume is back, restart the app and repeat `DELETE /users/:userId`; `failed` rows of `storage_cleanup_jobs` have to be queued again by hand. In development and tests the folder and the marker are created on start
- **Unfinished photo writes:** on start the app removes `<key>.tmp-…` files a dead process left. A single instance only: a second one would remove a write still in progress (that upload gets 503)
- **List** (`GET /admin/users`): needs `users@list`; returns `{ items, nextCursor }` with the same safe profiles, emails unmasked, all five statuses. Query: `limit` (1-100, default 20), `searchBy` + `q` (`id` exact; `email` or `displayName` from the beginning, at least 3 characters), `status`, `sort` (`createdAt`/`id`), `order` (`asc`/`desc`; default `createdAt desc`), `cursor`. Any other or repeated parameter is 400. No page numbers and no total count
- **Next page of the list:** send `nextCursor` as `cursor` with the same other parameters; `null` means the end. The cursor is signed, lives 15 minutes from the first page and gives no access by itself; a changed, expired or foreign one is 400 `invalid_cursor`: start again without it. Users registered after the first page are not in the walk. Limits: `THROTTLE_USER_LIST_LIMIT` (60) per user and `THROTTLE_USER_LIST_IP_LIMIT` (120) per IP in `THROTTLE_USER_LIST_TTL` (1 minute); the global limit (`THROTTLE_GLOBAL_LIMIT`, 10 per 10 s) also applies and is reached first with the defaults. A query longer than 2 s is cancelled, 503
- **Cursor keys** (required): `USER_LIST_CURSOR_HMAC_KEYS` holds `kid:secret` pairs separated by commas (secret: at least 32 bytes, no commas or spaces, different from every other key), `USER_LIST_CURSOR_ACTIVE_KEY_ID` names the one that signs. Rotation, a restart of every instance after each step: 1) add the new key to the list; 2) make it active; 3) after 15 minutes 30 seconds remove the old one
- **Change** (`PATCH /users/:userId`): 1-3 of `displayName` (null clears it), `email`, `status` (`active`/`blocked`). Your own `displayName` needs `users@update`; someone else's profile, or `email`/`status` even for yourself, also `users@update_any`, checked before the lookup. Unknown, repeated or read-only fields are 400; values equal to the current ones change nothing (same `updatedAt`). Per-user limit: `THROTTLE_USER_UPDATE_LIMIT` (30) per `THROTTLE_USER_UPDATE_TTL` (1 hour)
- **Blocking:** `status: blocked` ends the user's sessions (access and refresh check the status) and consumes an open login code. It is refused (409 `rbac_last_manager`) when no other active user with `rbac@manage` would remain. Lock order everywhere: policy version → user row → the user's challenges
- **Photo upload** (`PUT /users/:userId/photo`, multipart field `file`): one JPEG, PNG or WebP up to 5 MiB, 64x64-4096x4096, not animated. The server checks the signature against the declared type, applies EXIF orientation, fits it into 1024x1024 and stores a new WebP without metadata under a random key; same access and change limit as PATCH. `DELETE /users/:userId/photo` removes the link at once (204)
- **Photo cleanup:** replaced and cleared objects are queued in `storage_cleanup_jobs` in the same transaction and removed by a background worker (5 tries, 1 minute apart, then `failed`); objects older than an hour that no profile points to are removed too. Settings: `STORAGE_CLEANUP_ENABLED`, `STORAGE_CLEANUP_INTERVAL_MS`, `STORAGE_ORPHAN_SCAN_INTERVAL_MS`. Images are processed with `sharp` (native libvips, installed by npm). The local folder works for one instance only; several instances need `s3`
- **Deletion** (`DELETE /users/:userId`, header `Idempotency-Key`: 32 lowercase hex, chosen by the client): `users@delete` and `users@delete_any`, someone else only (own id is 403 `self_confirmation_required`). 202 with `jobId`, `status`, `statusUrl`; at once the user is `deleting`, loses roles, sessions and open codes. A repeat returns the same job and queues a `failed` one again. Refused with 409 when no active `rbac@manage` holder would remain
- **Deleting yourself** (`users@delete`, own id only): `POST /users/:userId/deletion-challenge` (no body) mails a code or a link to the current address (`DELETION_CONFIRMATION_METHOD`: `otp` or `magic_link`), `…/deletion-challenge/resend` (`challengeId`) sends a new one; 60 s between letters, 5 letters an hour. `POST /users/:userId/deletion-confirm` with the header `Idempotency-Key` and `{ challengeId, code }` or `{ token }` starts the same job as `DELETE`, answers 202 and expires both auth cookies. If the answer is lost, send the same request again: a known key returns its job even without a session. Changing the email or blocking the user closes an open code. Required settings: `DELETION_CHALLENGE_HMAC_KEY` (at least 32 bytes, its own value), `DELETION_CONFIRM_URL` (frontend page; it gets `#token=…` and POSTs it)
- **Deletion status** (`GET /users/:userId/deletion-status`): `jobId`, `status` (`queued`/`running`/`succeeded`/`failed`), `createdAt`, `updatedAt`, `finishedAt`. Either header `Deletion-Receipt` (the `Idempotency-Key` value, no session needed) or an admin session with `users@delete` and `users@delete_any` for another id. Limit per IP: `THROTTLE_DELETION_STATUS_LIMIT` (60) per `THROTTLE_DELETION_STATUS_TTL` (1 minute)
- **Deletion worker:** erases the files, then anonymizes the account (random `…@example.invalid` email, no name, photo or password; status `deleted`, the old email can register again). Up to 5 tries, 1 minute apart, then `failed`; a job of a dead process is taken again when its lease ends. Settings: `DELETION_WORKER_ENABLED` (true), `DELETION_WORKER_INTERVAL_MS` (10000, at least 1000), `DELETION_WORKER_LEASE_SECONDS` (300, at least 60). Shutdown: see «Background tasks» in Core Modules
- **Old attempts:** login, email change and deletion attempts whose last letter is older than `CHALLENGE_RETENTION_DAYS` (30, 1-3650) are deleted, open or closed, in batches of 500 (at most 20 per table and run). An attempt being confirmed at that moment is skipped until the next run. Settings: `CHALLENGE_RETENTION_ENABLED` (true), `CHALLENGE_RETENTION_INTERVAL_MS` (86400000, 1000-2147483647); the log has the table and the count only
- **A module that stores user data** must register an eraser: implement `UserDataEraser` (`src/core/erasure`, idempotent, lists its `tables`) and call `UserDataErasers.register()` in `onModuleInit`. A table linked to `users` without one makes `/health/ready` show `userData: down`, `DELETE` answer 503 and the worker stay idle
- **Operators:** the global limit (`THROTTLE_GLOBAL_LIMIT`, 10 per `THROTTLE_GLOBAL_TTL` of 10 s, per IP and route) runs before every limit above; raise it, or one IP may never reach them
- **JSON bodies** with a repeated key are 400 on every route (otherwise the last value would silently win)
- **Layout:** the routes live in `UserViewModule`, `UserUpdateModule` and `UserPhotoModule` on top of `UsersModule` (data only): `AuthModule` and `RbacModule` already depend on `UsersModule`, so routes that need the authorization policy cannot sit inside it

## File conversion

- **Routes** (Swagger tag `transformations`, both need `transformations@convert`): `POST /api/convert` converts one file, `GET /api/convert/formats` lists the directions: CSV, JSON, XML and YAML, each into the other three
- **Request:** multipart with `file` (`.csv`, `.json`, `.xml`, `.yaml`, `.yml`), `targetFormat` and an optional `save` (`true`/`false`). `save=true` also keeps the result, see "Saved results". The answer is the file itself with `X-Transformation-Id`
- **Rules:** CSV has a header with unique names, its values stay strings; JSON/YAML → CSV takes an array of flat objects with the same keys; CSV ↔ XML is `<rows><row><field name="…">`; XML ↔ JSON/YAML uses `@attribute`, `#text` and an array for repeated elements, with one root key. `null` becomes an empty string in CSV and XML. Text is UTF-8
- **Refused instead of changed silently:** integers beyond 2^53, `NaN`, `Infinity`, repeated JSON keys, custom YAML tags, any DTD, nesting deeper than 100. Known limits: fractions are rounded to a JavaScript number, and a column with a numeric name (`1`) comes first in JSON and YAML
- **Limits:** input `TRANSFORM_{CSV,JSON,XML,YAML}_MAX_BYTES` (10 MiB each, at most 50 MiB), result 50 MiB, 30 seconds including the queue. A larger input needs more `TRANSFORM_WORKER_MEMORY_MB`
- **Threads:** the work runs in `TRANSFORM_POOL_THREADS` (2) worker threads, `TRANSFORM_POOL_QUEUE` (8) requests wait, the next gets 503 `conversion_busy`. Plan for threads × `TRANSFORM_WORKER_MEMORY_MB` (1024) on top of the API process. A document that needs more is 413 `document_too_complex`; many of them with `errorName: ERR_WORKER_OUT_OF_MEMORY` in the log mean the limit is too small
- **Per user:** `TRANSFORM_USER_CONCURRENCY` (2) conversions of one user at once, text and images together; the next gets 429 `conversion_limit`, without a history row
- **Temporary files:** `TRANSFORM_TEMP_DIR` (`./storage/tmp`), random names, removed after every request; the next start removes what a dead process left (older than an hour). The folder must not be public
- **History:** `transformations` keeps the formats, sizes, duration and error code of every attempt with a known pair, never the content or the file name. No row, no result (503)
- **A new kind of file:** register `Converter`s in `ConverterRegistry` and call `TransformationRunner` from the route; the shared part does not change

### Images

- **Routes** (the same permission): `POST /api/images/convert` converts PNG to JPEG, JPEG to PNG and SVG to either, `GET /api/images/convert/formats` lists the directions
- **Request:** multipart with `file` (`.png`, `.jpg`, `.jpeg`, `.svg` as `image/svg+xml`; extension, MIME type and content must agree), `targetFormat` (`png`, `jpeg`), optional `save` and `options`. `options` is JSON, only for a JPEG result: `{"quality":85,"background":"#ffffff"}` (these are the defaults; `quality` 1–100). For an SVG source also `width` and `height` (integers 1–4096; one of them keeps the proportions). An unknown or inapplicable field is 400 `invalid_options`
- **Result:** encoded anew with EXIF orientation applied; EXIF, GPS and the color profile are dropped, so shades may differ slightly from a file with a wide-gamut profile. Transparent pixels take `background` in JPEG
- **SVG:** parsed before rendering; a DTD, processing instructions, `script`, `foreignObject`, `on*` attributes and any reference other than `#id` (`href`, `url(...)`, `@import`) are 400 `unsafe_svg`, so the renderer has no link to follow. The size is the request's, else the file's `width`/`height` (units at 96 DPI) or `viewBox`, else 1024×1024; a result over 4096 per side is 400 `unsupported_dimensions`
- **Limits:** input `TRANSFORM_{PNG,JPEG,SVG}_MAX_BYTES` (10 MiB each), each side at most 4096 pixels (checked from the header, before decoding), the same result limit and 30 seconds as for text. Animated PNG is refused
- **Processes:** native image code cannot be interrupted, so each conversion runs in its own child process, killed at the timeout. `TRANSFORM_IMAGE_PROCESSES` (2) run at once, `TRANSFORM_IMAGE_QUEUE` (8) wait, the next gets 503 `conversion_busy`. They come on top of the text threads and have no memory limit of their own: limit the memory of the container. The per-user `TRANSFORM_USER_CONCURRENCY` counts image conversions too

### History

- **Routes** (Swagger tag `transformations`): `GET /api/transformations/history` returns your own conversions (`transformations@history`), `GET /admin/users/:userId/transformations/history` those of a user (`transformations@history_any`, checked before the lookup; then a missing user is 404)
- **Query:** `limit` (1-100, default 20), `type` (`file`/`image`), `sourceFormat`, `targetFormat`, `status` (`success`/`error`), `createdAtFrom` (inclusive), `createdAtTo` (exclusive; UTC like `2026-01-31T12:00:00Z`), `cursor`. Any other or repeated parameter and `createdAtFrom >= createdAtTo` are 400
- **Answer:** `{ items, nextCursor }`, newest first; no user id, email or file name. `storageStatus`, `hasStoredFile` and `fileExpiresAt` tell about the saved result
- **Next page:** send `nextCursor` as `cursor` with the same `limit` and filters; `null` means the end. A broken cursor or one of another query is 400 `invalid_cursor`: start again without it
- **Limit:** `THROTTLE_HISTORY_LIMIT` (60) pages per user in `THROTTLE_HISTORY_TTL` (60000 ms), own and admin together, then 429 `too_many_history_requests`; the global limit also applies
- **Retention:** a timer removes rows older than `TRANSFORM_HISTORY_RETENTION_DAYS` (90, 1-3650) in small batches. `TRANSFORM_RETENTION_ENABLED` (true), `TRANSFORM_RETENTION_INTERVAL_MS` (3600000, at least 1000). The saved file goes first, then its row

### Saved results

- **Saving:** with `save=true` the answer does not wait for the storage. `X-Save-Status` is `pending` (a background task stores the file), `error` (it will not be stored, the conversion itself succeeded) or `not_requested`
- **Status:** `storageStatus` in the history goes from `pending` to `available` or `error`. While the storage is down the task tries again. After 15 minutes the row becomes `error`, but only once the storage confirms that no object is left; after `error` convert the file again
- **Routes** (Swagger tag `transformations`): `GET /api/transformations/history/:itemId/download` returns your own file (`transformations@download`), `GET /admin/users/:userId/transformations/history/:itemId/download` that of a user (`transformations@download_any`)
- **Answers:** 404 for a missing, foreign, not saved or expired file, 409 `file_not_ready` while it is `pending`, 503 when the storage or its object is not available
- **Limit:** `THROTTLE_DOWNLOAD_LIMIT` (60) downloads per user in `THROTTLE_DOWNLOAD_TTL` (60000 ms), own and admin together, then 429
- **Storage:** `TRANSFORM_STORAGE_DRIVER`: `local` (default, folder `TRANSFORM_STORAGE_DIR`, `./storage/results`; it must not be public and works for a single app instance only) or `s3` (see "S3 storage"). The temporary copy made before the background write stays in `TRANSFORM_STORAGE_DIR/staging` with both drivers, so several instances do not share it
- **Storage marker:** the folder holds an empty file `.result-storage`. Without it the storage counts as not mounted: nothing is written, and no row is deleted as "file already gone". The app creates it on start with either driver (staging needs it with `s3` too), except with `NODE_ENV=production`: there create it once on the real volume, before the first start; if the app is already running, restart it
- **Term:** a file is deleted after `TRANSFORM_FILE_RETENTION_DAYS` (90, 1-3650), its history row stays. Deleting a user deletes the files first
- **Background task:** `TRANSFORM_STORAGE_WORKER_ENABLED` (true), `TRANSFORM_STORAGE_WORKER_INTERVAL_MS` (5000, at least 1000)

## S3 storage

Saved results and profile photos can live in an S3-compatible bucket: objects `results/<uuid>` and `photos/<key>`. The drivers are independent. The app never creates the bucket, and existing local files are not moved.

**Local MinIO:** `docker compose up -d` starts it (API http://localhost:9100, console http://localhost:9101, login `file-converter` / `file-converter-dev-secret` from `docker-compose.yml`, local only) and creates the private bucket `file-converter`. To switch, set in `.env` and restart:

```bash
TRANSFORM_STORAGE_DRIVER=s3
USERS_PHOTO_STORAGE_DRIVER=s3
S3_ENDPOINT=http://localhost:9100
S3_REGION=us-east-1
S3_BUCKET=file-converter
S3_ACCESS_KEY_ID=file-converter
S3_SECRET_ACCESS_KEY=file-converter-dev-secret
S3_FORCE_PATH_STYLE=true
```

With `TRANSFORM_STORAGE_DRIVER=s3` staging stays in `TRANSFORM_STORAGE_DIR` on the local disk; its marker is created on start outside production, see "Saved results".

`S3_REQUEST_TIMEOUT_MS` (10000, 1000-60000) limits connecting and waiting for the response headers of one attempt (2 attempts, a streamed write has one), and the silence on a socket until the body ends: a download whose S3 body stalls, or whose client stops reading, for that long is cut.

**Startup check.** Each `s3` driver asks for the bucket (`HeadBucket`) when the app starts. In production a refusal (HTTP 3xx or 4xx except 408 and 429: no such bucket, wrong credentials, wrong endpoint path) or a host name that does not exist (`ENOTFOUND`) stops the start. No answer for another reason (refused connection, timeout, a mistyped port, a DNS server that is busy) and 5xx are only logged, and the app starts. The check does not prove the rights to write and delete.

**Deploy checklist**

- A private bucket: block all public access, no presigned or direct links
- On EC2 an IAM role (keys left empty, instance metadata hop limit 2 for Docker), elsewhere a separate user with keys; either one limited to this bucket: `s3:ListBucket` on the bucket, `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on its objects
- `S3_*` come from the secret store, not from the repository
- AWS: do not set `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE=false`, set `S3_REGION`. Another provider: set its endpoint (and path style if it needs it); it has to support `PutObject` with `If-None-Match: *`
- A persistent `TRANSFORM_STORAGE_DIR` with `.result-storage` for staging

## Deploy

One server with Docker: `docker-compose.prod.yml` runs Caddy (HTTPS), the app, Postgres and Redis; files live in S3 (checklist above). Only ports 80 and 443 are published.

1. On the server put `docker-compose.prod.yml` and `docker/Caddyfile`, copy `.env.production.example` to `.env` (`chmod 600`) and fill it in. `DOMAIN` must already point to the server
2. Build the image elsewhere (`docker build -t file-converter:<version> .`; a 2 GB server may run out of memory), copy it with `docker save` / `docker load`, set `APP_VERSION`
3. Before the first start create the staging marker: `docker compose -f docker-compose.prod.yml run --rm --no-deps app touch storage/results/.result-storage`
4. `docker compose -f docker-compose.prod.yml up -d`; migrations run on start
5. Readiness (404 from outside): `docker compose -f docker-compose.prod.yml exec app node -e "fetch('http://127.0.0.1:3007/health/ready').then(async (r) => console.log(r.status, await r.text()))"`

- **Update:** load the new image, change `APP_VERSION`, run `up -d` again; a few seconds of downtime. Rollback is the previous version, if the migrations allow it
- **Backup:** `docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U file_converter -d file_converter -Fc > backup.dump`, kept outside the server
- **Never** run `down -v`: it deletes the database, the certificates and the staging marker
- **Redis** keeps nothing on disk: a restart resets the rate-limit counters

## Observability

OpenTelemetry SDK is loaded with `node --require ./dist/instrumentation.js` before Nest, so it can patch HTTP, Fastify, `pg`, `ioredis` and Nest (`src/core/telemetry`). It exports traces and metrics over OTLP/HTTP to `OTEL_EXPORTER_OTLP_ENDPOINT`; logs stay JSON in stdout with `traceId` and `spanId`.

```bash
docker compose --profile observability up -d
npm run start:otel
```

Traces: Jaeger UI at http://localhost:16686 (service `file-converter`). Metrics: `docker compose logs -f otel-collector`.

- **Spans:** HTTP request (with `app.request_id`), Fastify, SQL, Redis, Nest, and `transformation.run` around one conversion attempt
- **Metrics:** `transformation.conversions` and `transformation.duration` (type, outcome, formats of a registered pair, error code), HTTP request duration by route
- **Never sent:** headers (the client IP and User-Agent included), bodies, SQL parameter values, Redis keys and values, query values (`q=REDACTED`, also in Nest's `url.full`), user ids, file contents. `transformation.run` records only the error code; library spans (pg, Nest) may still carry an error message
- **Off:** `OTEL_SDK_DISABLED=true`; sampling: `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG`. Unit and e2e tests do not load the SDK
- Locally the collector sends traces to Jaeger (in memory, lost on restart) and prints metrics (`debug` exporter); a production backend is configured in the collector, not in the app

## Libraries

| Purpose     | Library                              |
| ----------- | ------------------------------------ |
| HTTP        | Fastify (`@nestjs/platform-fastify`) |
| Validation  | Joi                                  |
| ORM         | TypeORM (`@nestjs/typeorm`)          |
| Database    | PostgreSQL (`pg`)                    |
| Rate limits | Redis (`ioredis`)                    |
| Telemetry   | OpenTelemetry (`@opentelemetry/sdk-node`, `@fastify/otel`) |
| Conversion  | `csv-parse`, `csv-stringify`, `jsonc-parser`, `js-yaml`, `saxes`, `fast-xml-builder`; images: `sharp` (librsvg for SVG); threads: `piscina` |

## Core Modules

| Purpose       | Module                                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Configuration | `ConfigModule`                                                                                                                           |
| Database      | `DatabaseModule`                                                                                                                         |
| Health Check  | `HealthModule`: `GET /health/live` (process alive), `GET /health/ready` (database, Redis, route access declarations, RBAC policy loaded, the role `user`, user data erasers) |
| Background tasks | `BackgroundModule`: one `BackgroundTasks` runs the timers of every worker (deletion, photo cleanup, saved results, history and attempt retention). A task never overlaps itself; a run longer than its limit logs `background_task_hung` and later ticks are skipped until it ends. On SIGTERM no new run starts, running ones get an abort signal and the app waits for them at most 8 s in total (`background_tasks_shutdown_timeout`), then closes the database: unfinished work is taken again later |

## Adding a Module

```bash
nest generate module <name>
nest generate controller <name>
nest generate service <name>
```

## Code Style

- Use `@` aliases for imports (e.g., `@config/config.service`)
- Run `npm run format` before committing
- Follow NestJS module pattern
