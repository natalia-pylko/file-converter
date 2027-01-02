import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import type { Config } from '@/core/config/config.types';
import { RbacBootstrap } from '@/modules/rbac/bootstrap/rbac-bootstrap';
import { RbacPolicyRepository } from '@/modules/rbac/policy/rbac-policy.repository';
import { RbacSnapshotStore } from '@/modules/rbac/policy/rbac-snapshot.store';
import { UserPhotoEraser } from '@/modules/users/photo/user-photo.eraser';

import { createTestApp } from '../../support/create-test-app';
import { deadRedisOverride } from '../../support/redis-down';
import { resetRbac } from '../rbac/rbac-test-kit';
import { MisconfiguredTestModule } from '../../support/misconfigured-test.module';

describe('GET /health/live and /health/ready (e2e)', () => {
  let app: NestFastifyApplication;

  beforeEach(async () => {
    app = await createTestApp();
    // Other specs may leave roles without `user`: start from the default configuration.
    await resetRbac(app);
    await app.get(RbacBootstrap).onApplicationBootstrap();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('live returns 200 even when Redis does not answer', async () => {
    await app.close();
    app = await createTestApp({ overrides: [deadRedisOverride()] });

    const res = await app.inject({ method: 'GET', url: '/health/live' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('ready returns 200 with the database, Redis, routes, rbac and user data up', async () => {
    const res = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'ok',
      details: {
        database: { status: 'up' },
        redis: { status: 'up' },
        routes: { status: 'up' },
        rbac: { status: 'up' },
        defaultRole: { status: 'up' },
        userData: { status: 'up' },
      },
    });
  });

  it('ready returns 503 with only a count when user data has no eraser', async () => {
    await app.close();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    // A plain object has no lifecycle hooks: the photo eraser is never registered.
    app = await createTestApp({ overrides: [{ provide: UserPhotoEraser, useValue: {} }] });

    const res = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 'error',
      details: { userData: { status: 'down', problems: 1 } },
    });
    expect(res.body).not.toContain('storage_cleanup_jobs');
  });

  it('rbac is down after a failed snapshot reload and up again after a good one', async () => {
    const store = app.get(RbacSnapshotStore);
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const failing = jest
      .spyOn(RbacPolicyRepository.prototype, 'readSnapshotRows')
      .mockRejectedValue(new Error('db blip'));
    await app
      .get(DataSource)
      .query('UPDATE rbac_policy_state SET version = version + 1 WHERE id = 1');
    await expect(store.freshSnapshot()).rejects.toThrow();

    const down = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(down.statusCode).toBe(503);
    expect(down.json()).toMatchObject({ details: { rbac: { status: 'down' } } });

    failing.mockRestore();
    await store.freshSnapshot();
    const up = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(up.statusCode).toBe(200);
  });

  it('ready is not rate limited: more probes than the global limit all get 200', async () => {
    const limit = Number(app.get(ConfigService).get('THROTTLE_GLOBAL_LIMIT'));

    for (let i = 0; i <= limit; i++) {
      const res = await app.inject({ method: 'GET', url: '/health/ready' });
      expect(res.statusCode).toBe(200);
    }
  });

  it('ready returns 503 with redis down when Redis does not answer', async () => {
    await app.close();
    app = await createTestApp({ overrides: [deadRedisOverride()] });

    const res = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 'error',
      details: { database: { status: 'up' }, redis: { status: 'down' } },
    });
  });

  it('ready returns 503 with routes down and only a count when a route has no declaration', async () => {
    await app.close();
    app = await createTestApp({ imports: [MisconfiguredTestModule] });

    const res = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 'error',
      details: { routes: { status: 'down', problems: 1 } },
    });
    expect(res.body).not.toContain('Misconfigured');
    expect(res.body).not.toContain('forgotten');
  });

  it('HEALTH_CHECK_ENABLED=false skips DB and Redis but still reports routes down', async () => {
    await app.close();
    app = await createTestApp({ imports: [MisconfiguredTestModule] });
    // The controller reads the flag per request, so the switch can be flipped on the live app.
    const config = app.get(ConfigService);
    const realGet = config.get.bind(config) as (key: keyof Config) => unknown;
    jest
      .spyOn(config, 'get')
      .mockImplementation(
        <T extends keyof Config>(key: T) =>
          (key === 'HEALTH_CHECK_ENABLED' ? false : realGet(key)) as Config[T],
      );

    const res = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(res.statusCode).toBe(503);
    expect(res.json<{ details: unknown }>().details).toEqual({
      routes: { status: 'down', problems: 1 },
      rbac: { status: 'up' },
      defaultRole: { status: 'up' },
      userData: { status: 'up' },
    });
  });
});
