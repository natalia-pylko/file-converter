import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';
import { RbacBootstrap } from '@/modules/rbac/bootstrap/rbac-bootstrap';

import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';
import { tokenOf } from '../../../support/auth-cookies';
import { assignRole, readVersion, resetRbac } from '../rbac-test-kit';

export const ADMIN = { email: 'rbac-admin@example.com', password: 'Secret123' };
export const MEMBER = { email: 'rbac-member@example.com', password: 'Secret123' };

export interface AdminKit {
  app: NestFastifyApplication;
  adminId: string;
  memberId: string;
  /** As the admin: access cookie + trusted Origin + CSRF header. */
  asAdmin: (method: Method, url: string, payload?: object) => ReturnType<Inject>;
  asMember: (method: Method, url: string, payload?: object) => ReturnType<Inject>;
  /** No cookie at all: the guard answers 401 first. */
  anonymous: (method: Method, url: string, payload?: object) => ReturnType<Inject>;
  version: () => Promise<number>;
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Inject = NestFastifyApplication['inject'];

/** Course config from the bootstrap; ADMIN has `admin` (+ `user`), MEMBER only `user`. */
export async function startAdminApp(): Promise<AdminKit> {
  const app = await createTestApp();
  await truncateTables(app, 'email_confirmations', 'users');
  await resetRbac(app);
  const [origin] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));

  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  for (const user of [ADMIN, MEMBER]) {
    await app.inject({ method: 'POST', url: '/auth/register', payload: user });
    tokens[user.email] = tokenOf(
      await app.inject({ method: 'POST', url: '/auth/login', payload: user }),
      'access_token',
    );
    [{ id: ids[user.email] }] = await app
      .get(DataSource)
      .query<{ id: string }[]>('SELECT id FROM users WHERE email = $1', [user.email]);
  }
  // Empty config at registration: the seed gives `user` to both, then ADMIN gets `admin`.
  await app.get(RbacBootstrap).seedInTransaction();
  await assignRole(app, ids[ADMIN.email], 'admin');

  const as = (token?: string) => (method: Method, url: string, payload?: object) =>
    app.inject({
      method,
      url,
      payload,
      headers: { origin, 'x-csrf-protection': '1' },
      cookies: token ? { access_token: token } : {},
    });

  return {
    app,
    adminId: ids[ADMIN.email],
    memberId: ids[MEMBER.email],
    asAdmin: as(tokens[ADMIN.email]),
    asMember: as(tokens[MEMBER.email]),
    anonymous: as(),
    version: () => readVersion(app),
  };
}
