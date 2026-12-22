import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';

describe('Strict JSON bodies (e2e)', () => {
  let app: NestFastifyApplication;

  const post = (payload: string, contentType = 'application/json') =>
    app.inject({
      method: 'POST',
      url: '/auth/register',
      headers: { 'content-type': contentType },
      payload,
    });

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await truncateTables(app, 'users');
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
  });

  it('rejects a duplicate key with the same 400 as malformed JSON, and writes nothing', async () => {
    // Without the check the last value wins and this body registers a user.
    const duplicate = await post(
      '{"email":"bad","email":"user@example.com","password":"Secret123"}',
    );
    const malformed = await post('{"email":');

    expect(duplicate.statusCode).toBe(400);
    expect(Object.keys(duplicate.json()).sort()).toEqual(Object.keys(malformed.json()).sort());
    expect(duplicate.json()).toMatchObject({ statusCode: 400 });
    expect(duplicate.body).not.toContain('user@example.com');
    const rows: { count: number }[] = await app
      .get(DataSource)
      .query('SELECT count(*)::int AS count FROM users');
    expect(rows[0].count).toBe(0);
  });

  it('answers exactly like malformed JSON and is not logged as a server error', async () => {
    const errorLog = jest.spyOn(Logger.prototype, 'error');

    const duplicate = await post('{"a":1,"a":2}');
    const malformed = await post('{"a":');

    expect(duplicate.json()).toEqual(malformed.json());
    expect(errorLog).not.toHaveBeenCalled();
  });

  it('checks a JSON body with a charset parameter too', async () => {
    const res = await post(
      '{"email":"bad","email":"user@example.com","password":"Secret123"}',
      'application/json; charset=utf-8',
    );

    expect(res.statusCode).toBe(400);
  });

  it('still rejects __proto__ in the body', async () => {
    const res = await post('{"__proto__":{"x":1},"email":"user@example.com"}');

    expect(res.statusCode).toBe(400);
  });

  it('passes a body without duplicates to validation', async () => {
    const res = await post('{"email":"not-an-email","password":"Secret123"}');

    expect(res.statusCode).toBe(400);
    expect(res.json<{ message: string[] }>().message).toEqual([
      'email must be a valid email address',
    ]);
  });
});
