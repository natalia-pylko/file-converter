import { HealthIndicatorService } from '@nestjs/terminus';

import { PolicyHealthIndicator } from './policy.health';
import type { PolicyReadiness } from './policy-readiness';

describe('PolicyHealthIndicator', () => {
  const policy = { ready: jest.fn<boolean, []>() };
  const indicator = new PolicyHealthIndicator(
    new HealthIndicatorService(),
    policy as PolicyReadiness,
  );

  it('is up when the policy is loaded', () => {
    policy.ready.mockReturnValue(true);

    expect(indicator.check('rbac')).toEqual({ rbac: { status: 'up' } });
  });

  it('is down without details when it is not', () => {
    policy.ready.mockReturnValue(false);

    expect(indicator.check('rbac')).toEqual({ rbac: { status: 'down' } });
  });
});
