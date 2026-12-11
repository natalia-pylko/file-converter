import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { RouteAccessCheck } from '@/core/access/route-access.check';

import { createTestApp } from '../../support/create-test-app';

describe('Route access declarations (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  // A new route without @Public() or a permission fails here, not in production.
  it('every route of the app has exactly one valid declaration', () => {
    expect(app.get(RouteAccessCheck).problems()).toEqual([]);
  });
});
