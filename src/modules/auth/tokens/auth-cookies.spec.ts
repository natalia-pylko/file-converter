import fastifyCookie from '@fastify/cookie';
import Fastify, { FastifyInstance } from 'fastify';

import { ConfigService } from '@/core/config/config.service';

import { AuthCookies } from './auth-cookies';

const pair = { accessToken: 'access.jwt.value', refreshToken: 'refresh.jwt.value' };

/** Real Fastify + @fastify/cookie: checks the exact Set-Cookie strings a browser receives. */
async function appWith(sameSite: 'strict' | 'none'): Promise<FastifyInstance> {
  const cookies = new AuthCookies({ get: () => sameSite } as unknown as ConfigService);
  const app = Fastify();
  await app.register(fastifyCookie);
  app.post('/set', (_request, reply) => {
    cookies.set(reply, pair);
    return reply.status(204).send();
  });
  app.post('/clear', (_request, reply) => {
    cookies.clear(reply);
    return reply.status(204).send();
  });
  app.post('/read', (request) => ({
    access: cookies.read(request, 'access') ?? null,
    refresh: cookies.read(request, 'refresh') ?? null,
  }));
  return app;
}

const setCookies = (header: string | string[] | undefined): string[] =>
  Array.isArray(header) ? header : header ? [header] : [];

describe('AuthCookies', () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app?.close();
  });

  it('sets both cookies HttpOnly, Secure, SameSite=Strict, host-only, Max-Age = token TTL', async () => {
    app = await appWith('strict');

    const response = await app.inject({ method: 'POST', url: '/set' });

    expect(setCookies(response.headers['set-cookie'])).toEqual([
      'access_token=access.jwt.value; Max-Age=900; Path=/; HttpOnly; Secure; SameSite=Strict',
      'refresh_token=refresh.jwt.value; Max-Age=2592000; Path=/auth/refresh; HttpOnly; Secure; SameSite=Strict',
    ]);
  });

  it('uses SameSite=None for a trusted frontend on another site', async () => {
    app = await appWith('none');

    const response = await app.inject({ method: 'POST', url: '/set' });

    for (const cookie of setCookies(response.headers['set-cookie'])) {
      expect(cookie).toContain('SameSite=None');
      expect(cookie).toContain('Secure');
    }
  });

  it('clears both cookies with the same Path, Secure and SameSite', async () => {
    app = await appWith('strict');

    const response = await app.inject({ method: 'POST', url: '/clear' });

    const [access, refresh] = setCookies(response.headers['set-cookie']);
    expect(access).toMatch(/^access_token=; Max-Age=0; Path=\/; Expires=Thu, 01 Jan 1970/);
    expect(refresh).toMatch(
      /^refresh_token=; Max-Age=0; Path=\/auth\/refresh; Expires=Thu, 01 Jan 1970/,
    );
    for (const cookie of [access, refresh]) {
      expect(cookie).toContain('HttpOnly; Secure; SameSite=Strict');
      expect(cookie).not.toContain('Domain');
    }
  });

  it('reads tokens only from cookies', async () => {
    app = await appWith('strict');

    const response = await app.inject({
      method: 'POST',
      url: '/read?access_token=from-query',
      headers: { cookie: 'access_token=a1; refresh_token=r1' },
      payload: { refresh_token: 'from-body' },
    });

    expect(response.json()).toEqual({ access: 'a1', refresh: 'r1' });
  });
});
