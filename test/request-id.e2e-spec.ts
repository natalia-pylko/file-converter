import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createTestApp } from './create-test-app';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('X-Request-Id and access log (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
  });

  it('generates an id for an existing route', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('adds an id to an unknown route (404) too', async () => {
    const res = await app.inject({ method: 'GET', url: '/no-such-route' });

    expect(res.statusCode).toBe(404);
    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('keeps a safe id sent by the client', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'frontend-123' },
    });

    expect(res.headers['x-request-id']).toBe('frontend-123');
  });

  it('replaces an unsafe id (log injection attempt)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'x POST /admin 200' },
    });

    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('writes one access-log event with method, path, status, duration and the same id', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();

    const res = await app.inject({ method: 'GET', url: '/health?verbose=1' });

    const id = String(res.headers['x-request-id']);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringMatching(
          new RegExp(`^GET /health 200 \\d+ms reqId=${id}$`),
        ) as string,
        method: 'GET',
        path: '/health',
        status: 200,
        durationMs: expect.any(Number) as number,
        requestId: id,
      }),
    );
  });
});
