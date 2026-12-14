import { HealthIndicatorService } from '@nestjs/terminus';

import { PolicyHealthIndicator } from './policy.health';
import type { PolicyReadiness } from './policy-readiness';

describe('PolicyHealthIndicator', () => {
  const policy = { checkReady: jest.fn<Promise<boolean>, []>() };
  const indicator = new PolicyHealthIndicator(
    new HealthIndicatorService(),
    policy as PolicyReadiness,
  );

  it('is up when the policy is loaded', async () => {
    policy.checkReady.mockResolvedValue(true);

    await expect(indicator.check('rbac')).resolves.toEqual({ rbac: { status: 'up' } });
  });

  it('is down without details when it is not', async () => {
    policy.checkReady.mockResolvedValue(false);

    await expect(indicator.check('rbac')).resolves.toEqual({ rbac: { status: 'down' } });
  });
});
