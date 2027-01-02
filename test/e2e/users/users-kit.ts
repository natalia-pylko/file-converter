import { randomUUID } from 'node:crypto';

import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { UsersSettings } from '@/modules/users/common/users-settings';

import { tokenOf } from '../../support/auth-cookies';
import { createTestApp, ProviderOverride } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';
import { createPhotoDir, PhotoDir } from '../../support/photo-fixtures';
import { assignRole, grant, resetRbac } from '../rbac/rbac-test-kit';

/** Shared by the users e2e files (view and update): a real app, real sessions, real RBAC, a temporary photo folder. */

export const PUBLIC_BASE_URL = 'https://api.example.com';
export const PASSWORD = 'Secret123';
/** Role with `users@read` only, and a role with `users@read` + `users@read_any`. */
export const READER = 'scn-reader';
export const READER_ANY = 'scn-reader-any';

export interface Actor {
  id: string;
  email: string;
  cookies: { access_token: string };
}

export interface ViewApp {
  app: NestFastifyApplication;
  photos: PhotoDir;
  settings: UsersSettings;
}

export async function startViewApp(
  options: {
    ownLimit?: number;
    foreignLimit?: number;
    updateLimit?: number;
    overrides?: ProviderOverride[];
  } = {},
): Promise<ViewApp> {
  const photos = await createPhotoDir();
  const settings = {
    publicApiBaseUrl: PUBLIC_BASE_URL,
    photoDir: photos.dir,
    photoStorageDriver: 'local',
    nodeEnv: 'test',
    readWindowMs: 60_000,
    readOwnLimit: options.ownLimit ?? 120,
    readForeignLimit: options.foreignLimit ?? 60,
    updateWindowMs: 3_600_000,
    updateLimit: options.updateLimit ?? 30,
  } as UsersSettings;
  const app = await createTestApp({
    overrides: [{ provide: UsersSettings, useValue: settings }, ...(options.overrides ?? [])],
  });
  return { app, photos, settings };
}

/** Empty users and RBAC, then the two roles of the tests. */
export async function resetWorld(app: NestFastifyApplication): Promise<void> {
  await truncateTables(app, 'email_confirmations', 'users');
  await resetRbac(app);
  await grant(app, READER, 'users', ['read']);
  await grant(app, READER_ANY, 'users', ['read', 'read_any']);
}

/** A real session: register (confirmation is off in e2e), log in, optionally give roles. */
export async function signIn(
  app: NestFastifyApplication,
  email: string,
  roles: string[] = [],
): Promise<Actor> {
  const credentials = { email, password: PASSWORD };
  await app.inject({ method: 'POST', url: '/auth/register', payload: credentials });
  const login = await app.inject({ method: 'POST', url: '/auth/login', payload: credentials });
  const [{ id }] = await app
    .get(DataSource)
    .query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [email]);
  for (const role of roles) {
    await assignRole(app, id, role);
  }
  return { id, email, cookies: { access_token: tokenOf(login, 'access_token') } };
}

export interface TargetOptions {
  status?: string;
  displayName?: string | null;
  photoKey?: string | null;
}

/** A user straight into the table (no login): the thing being read. */
export async function insertTarget(
  app: NestFastifyApplication,
  email: string,
  { status = 'active', displayName = null, photoKey = null }: TargetOptions = {},
): Promise<string> {
  const deleted = status === 'deleted';
  const [{ id }] = await app.get(DataSource).query<{ id: string }[]>(
    `INSERT INTO users (email, password_hash, status, display_name, photo_key)
     VALUES ($1, $5, $2, $3, $4) RETURNING id`,
    deleted
      ? [email, status, null, null, null]
      : [email, status, displayName, photoKey, 'not-a-hash'],
  );
  return id;
}

export const setStatus = (app: NestFastifyApplication, id: string, status: string) =>
  app.get(DataSource).query(
    status === 'deleted'
      ? `UPDATE users SET status = $2, password_hash = NULL, display_name = NULL, photo_key = NULL
         WHERE id = $1`
      : 'UPDATE users SET status = $2 WHERE id = $1',
    [id, status],
  );

export const getAs = (app: NestFastifyApplication, url: string, actor?: Actor) =>
  app.inject({ method: 'GET', url, cookies: actor?.cookies });

export const unknownId = (): string => randomUUID();

export const PERMISSION_DENIED = {
  statusCode: 403,
  error: 'Forbidden',
  message: 'Not allowed',
  code: 'permission_denied',
};
export const USER_NOT_FOUND = {
  statusCode: 404,
  error: 'Not Found',
  message: 'User not found',
  code: 'user_not_found',
};

export const PROFILE_KEYS = [
  'createdAt',
  'displayName',
  'email',
  'id',
  'photoUrl',
  'status',
  'updatedAt',
];
