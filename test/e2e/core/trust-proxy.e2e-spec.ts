import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfigService } from '@/core/config/config.service';

import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';

/** Rate limits count by `req.ip`: from a trusted proxy's X-Forwarded-For, never from a client's. */
describe('Client IP for rate limits (e2e)', () => {
  const PROXY = '10.0.0.5';

  let app: NestFastifyApplication;
  let limit: number;
  let emailNo = 0;

  /** POST /auth/register over a connection from `from`, with an optional X-Forwarded-For. */
  const register = (from: string, forwardedFor?: string) =>
    app.inject({
      method: 'POST',
      url: '/auth/register',
      remoteAddress: from,
      headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
      payload: { email: `user${emailNo++}@example.com`, password: 'Secret123' },
    });

  // A fresh app per test: rate limit counters live in memory.
  const start = async (trustProxy: string) => {
    app = await createTestApp({ trustProxy });
    await truncateTables(app, 'users');
    limit = Number(app.get(ConfigService).get('THROTTLE_REGISTER_LIMIT'));
  };

  afterEach(async () => {
    await app?.close();
  });

  describe('behind a trusted proxy', () => {
    beforeEach(() => start(PROXY));

    it('gives each client its own limit, though all requests come from the proxy', async () => {
      for (let i = 0; i < limit; i++) {
        expect((await register(PROXY, '203.0.113.1')).statusCode).toBe(201);
      }
      expect((await register(PROXY, '203.0.113.1')).statusCode).toBe(429);

      // Another client behind the same proxy is not blocked by the first one.
      expect((await register(PROXY, '203.0.113.2')).statusCode).toBe(201);
    });
  });

  describe('without a trusted proxy', () => {
    // Explicitly off, whatever the local .env says.
    beforeEach(() => start(''));

    it('ignores X-Forwarded-For, so a client cannot dodge the limit with a fake IP', async () => {
      const attacker = '203.0.113.9';

      for (let i = 0; i < limit; i++) {
        expect((await register(attacker, `198.51.100.${i}`)).statusCode).toBe(201);
      }

      expect((await register(attacker, '198.51.100.250')).statusCode).toBe(429);
    });
  });
});
