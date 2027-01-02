# File Converter

NestJS backend for file conversion. HTTP kernel is **Fastify** (`@nestjs/platform-fastify`), not Express — use Fastify plugins and types (`NestFastifyApplication`, `app.register(...)`) in `src/main.ts`. Compression (`@fastify/compress`) and cookies (`@fastify/cookie`) are already registered.

## Scripts

```bash
npm run start:dev    # Development with hot reload
npm run start:prod   # Production
npm run build        # Build
npm run lint         # Lint & fix
npm run test         # Unit tests
npm run test:e2e     # E2E tests
```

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

- **Local Postgres:** `docker compose up -d` (image and credentials from `.env` / `.env.example`)
- **Connection:** `DatabaseModule` (`src/core/database`) is imported in `AppModule`
- **Entities:** any `*.entity.ts` under `src/` is auto-loaded
- **Repositories:** `TypeOrmModule.forFeature([YourEntity])` in a feature module, then `@InjectRepository(YourEntity)`
- **Transactions:** `@Transactional()` from `typeorm-transactional` (context is initialized in `main.ts`)
- **Schema:** migrations in `src/database/migrations/`. `POSTGRES_SYNCHRONIZE` is `false` by default — do not rely on auto-sync

```bash
npm run migration:generate -- src/database/migrations/CreateUsers   # Generate from entity changes (name in PascalCase: CreateX, AddYToX)
npm run migration:run        # Apply pending migrations
npm run migration:revert     # Roll back the last migration
npm run migration:show       # List applied / pending
```

CLI uses `src/database/data-source.ts`. At runtime, Nest uses the DataSource from `DatabaseModule`. If `POSTGRES_MIGRATIONS_RUN=true`, pending migrations also run on app start.

## Redis

Rate-limit counters live in Redis, so every app instance shares one limit.

- **Local Redis:** `docker compose up -d` also starts it on host port **6380** (`REDIS_URL=redis://localhost:6380`)
- **Client:** one ioredis client from the global `RedisModule` (`src/core/redis`), injected with `@Inject(REDIS_CLIENT)`
- **Outage:** the app does not start without Redis; while it is down, rate-limited routes answer 503 (fail closed) and `/health/ready` shows `redis: down`
- **e2e:** use Redis DB 1, flushed before every test

## RBAC

Roles, permissions and grants live in PostgreSQL; every process keeps a read-only snapshot and reloads it when `rbac_policy_state.version` changes.

- **First start:** the empty config is seeded (`rbac@manage`, `users@*`, roles `user` and `admin`); existing active users get `user`, new ones get it on activation
- **First admin:** register and confirm a user, put its id into `RBAC_BOOTSTRAP_ADMIN_USER_ID`, restart. On every start, if no active user holds `rbac@manage`, this user (must be `active`) gets `admin`; otherwise a `warn` in the log, the app still starts
- **Outage:** while the snapshot cannot be loaded, protected routes answer 503 and `/health/ready` shows `rbac: down`
- **Admin API** (`rbac@manage`, Swagger tag `admin-rbac`): roles, permissions with actions, grants (`allActions: true` ↔ `actions: []`), user roles under `/admin/rbac/*`. Every write: lock the version row → change → at least one active user keeps `rbac@manage` (else 409 `rbac_last_manager`) → `version + 1`, one transaction; the next request of any process uses the new policy
- **Direct SQL** on RBAC tables is not supported unless it bumps `rbac_policy_state.version` in the same transaction

## Users

- **Routes** (Swagger tag `users`): `GET /users/:userId` returns the safe profile (`id`, `email`, `displayName`, `photoUrl`, `status`, `createdAt`, `updatedAt`), `GET /users/:userId/photo` the photo (WebP)
- **Access:** your own id needs `users@read`; someone else's also `users@read_any`, checked before the lookup (a missing id without it is 403, not 404). Reads are limited per user: `THROTTLE_USER_READ_OWN_LIMIT` (120) and `THROTTLE_USER_READ_FOREIGN_LIMIT` (60) per `THROTTLE_USER_READ_TTL`
- **Photos:** `users.photo_key` holds an opaque storage key, never a path or URL. `PhotoStorage` reads it; the development implementation is a local folder (`USERS_PHOTO_DIR`, default `./storage/photos`, git-ignored). `photoUrl` points at the protected route and is built from `PUBLIC_API_BASE_URL` (https in production)
- **Change** (`PATCH /users/:userId`): 1-3 of `displayName` (null clears it), `email`, `status` (`active`/`blocked`). Your own `displayName` needs `users@update`; someone else's profile, or `email`/`status` even for yourself, also `users@update_any`, checked before the lookup. Unknown, repeated or read-only fields are 400; values equal to the current ones change nothing (same `updatedAt`). Per-user limit: `THROTTLE_USER_UPDATE_LIMIT` (30) per `THROTTLE_USER_UPDATE_TTL` (1 hour)
- **Blocking:** `status: blocked` ends the user's sessions (access and refresh check the status) and consumes an open login code. It is refused (409 `rbac_last_manager`) when no other active user with `rbac@manage` would remain. Lock order everywhere: policy version → user row → the user's challenges
- **Photo upload** (`PUT /users/:userId/photo`, multipart field `file`): one JPEG, PNG or WebP up to 5 MiB, 64x64-4096x4096, not animated. The server checks the signature against the declared type, applies EXIF orientation, fits it into 1024x1024 and stores a new WebP without metadata under a random key; same access and change limit as PATCH. `DELETE /users/:userId/photo` removes the link at once (204)
- **Photo cleanup:** replaced and cleared objects are queued in `storage_cleanup_jobs` in the same transaction and removed by a background worker (5 tries, 1 minute apart, then `failed`); objects older than an hour that no profile points to are removed too. Settings: `STORAGE_CLEANUP_ENABLED`, `STORAGE_CLEANUP_INTERVAL_MS`, `STORAGE_ORPHAN_SCAN_INTERVAL_MS`. Images are processed with `sharp` (native libvips, installed by npm). Only the local folder storage exists (one instance, development); S3 is not implemented
- **JSON bodies** with a repeated key are 400 on every route (otherwise the last value would silently win)
- **Layout:** the routes live in `UserViewModule`, `UserUpdateModule` and `UserPhotoModule` on top of `UsersModule` (data only): `AuthModule` and `RbacModule` already depend on `UsersModule`, so routes that need the authorization policy cannot sit inside it

## Libraries

| Purpose     | Library                              |
| ----------- | ------------------------------------ |
| HTTP        | Fastify (`@nestjs/platform-fastify`) |
| Validation  | Joi                                  |
| ORM         | TypeORM (`@nestjs/typeorm`)          |
| Database    | PostgreSQL (`pg`)                    |
| Rate limits | Redis (`ioredis`)                    |

## Core Modules

| Purpose       | Module                                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Configuration | `ConfigModule`                                                                                                                           |
| Database      | `DatabaseModule`                                                                                                                         |
| Health Check  | `HealthModule`: `GET /health/live` (process alive), `GET /health/ready` (database, Redis, route access declarations, RBAC policy loaded) |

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
