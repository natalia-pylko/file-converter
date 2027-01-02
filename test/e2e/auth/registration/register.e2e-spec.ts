import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import argon2 from 'argon2';
import { DataSource } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';

import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('POST /auth/register (e2e)', () => {
  let app: NestFastifyApplication;

  const register = (body: object) =>
    app.inject({ method: 'POST', url: '/auth/register', payload: body });

  const valid = { email: 'user@example.com', password: 'Secret123' };

  const findPasswordHash = async (email: string): Promise<string> => {
    const [row] = await app
      .get(DataSource)
      .query<
        { password_hash: string }[]
      >('SELECT password_hash FROM users WHERE email = $1', [email]);
    return row.password_hash;
  };

  // One app for the file: limit counters are in Redis, flushed before every test.
  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await truncateTables(app, 'users');
  });

  afterEach(() => {
    // Also runs when an expect fails, so no spy leaks into the next test.
    jest.restoreAllMocks();
  });

  afterAll(() => app?.close());

  describe('201 Created', () => {
    it('returns id, normalized email and active status, nothing else', async () => {
      const res = await register({ email: '  User@Example.COM ', password: 'Secret123' });

      expect(res.statusCode).toBe(201);
      const body = res.json<Record<string, unknown>>();
      expect(Object.keys(body).sort()).toEqual(['email', 'id', 'status']);
      expect(body).toMatchObject({ email: 'user@example.com', status: 'active' });
      expect(body.id).toMatch(UUID);
    });

    it('stores an Argon2id hash, never the password', async () => {
      await register(valid);

      const hash = await findPasswordHash(valid.email);
      expect(hash.startsWith('$argon2id$')).toBe(true);
      expect(hash).not.toContain(valid.password);
    });

    it('hashes the password with its surrounding spaces (no trim)', async () => {
      const res = await register({ ...valid, password: ' Secret123 ' });
      expect(res.statusCode).toBe(201);

      const hash = await findPasswordHash(valid.email);
      await expect(argon2.verify(hash, ' Secret123 ')).resolves.toBe(true);
      await expect(argon2.verify(hash, 'Secret123')).resolves.toBe(false);
    });

    it('ignores fields the client must not set (status, id)', async () => {
      const res = await register({ ...valid, status: 'pending', id: 'my-id', role: 'admin' });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ status: 'active' });
      expect(res.json<{ id: string }>().id).toMatch(UUID);
    });

    it('treats user+tag@ as a separate address', async () => {
      await register(valid);
      const res = await register({ ...valid, email: 'user+tag@example.com' });

      expect(res.statusCode).toBe(201);
    });
  });

  describe('409 Conflict', () => {
    it('rejects an already registered email', async () => {
      await register(valid);
      const res = await register(valid);

      expect(res.statusCode).toBe(409);
      expect(JSON.stringify(res.json())).not.toMatch(UUID);
    });

    it('compares emails after normalization', async () => {
      await register(valid);
      const res = await register({ ...valid, email: ' USER@example.com' });

      expect(res.statusCode).toBe(409);
    });

    it('two simultaneous requests for one email: one 201, one 409, one row', async () => {
      // No pre-check in code: the UNIQUE constraint decides the race.
      const responses = await Promise.all([register(valid), register(valid)]);

      expect(responses.map((r) => r.statusCode).sort()).toEqual([201, 409]);
      const [{ count }] = await app
        .get(DataSource)
        .query<{ count: string }[]>('SELECT count(*) FROM users');
      expect(count).toBe('1');
    });
  });

  describe('400 Bad Request', () => {
    it.each([
      ['email is missing', { password: 'Secret123' }],
      ['email is invalid', { email: 'not-an-email', password: 'Secret123' }],
      ['password is missing', { email: 'user@example.com' }],
      ['password is shorter than 8', { email: 'user@example.com', password: 'Abc1234' }],
      ['password has no digit', { email: 'user@example.com', password: 'Password' }],
      ['password has no letter', { email: 'user@example.com', password: '12345678' }],
      ['password is too long', { email: 'user@example.com', password: `a1${'x'.repeat(127)}` }],
    ])('when %s', async (_case, body) => {
      const res = await register(body);

      expect(res.statusCode).toBe(400);
    });

    it('logs the failed attempt without the password', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      await register({ email: 'user@example.com', password: 'NoDigitsHere' });

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'POST', path: '/auth/register', status: 400 }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain('NoDigitsHere');
    });

    it('does not create a user', async () => {
      await register({ email: 'user@example.com', password: 'short1' });

      const [{ count }] = await app
        .get(DataSource)
        .query<{ count: string }[]>('SELECT count(*) FROM users');
      expect(count).toBe('0');
    });
  });

  describe('429 Too Many Requests', () => {
    it('blocks registration after THROTTLE_REGISTER_LIMIT requests', async () => {
      const limit = Number(app.get(ConfigService).get('THROTTLE_REGISTER_LIMIT'));

      for (let i = 0; i < limit; i++) {
        const res = await register({ ...valid, email: `user${i}@example.com` });
        expect(res.statusCode).toBe(201);
      }

      const blocked = await register({ ...valid, email: 'one-more@example.com' });
      expect(blocked.statusCode).toBe(429);
      // Named after the limit, as documented in OpenAPI.
      expect(blocked.headers['retry-after-register']).toBeDefined();
    });
  });
});
