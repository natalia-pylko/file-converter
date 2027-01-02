import { HealthIndicatorService } from '@nestjs/terminus';

import { DefaultRoleHealthIndicator } from './default-role.health';
import type { DefaultRoleReadiness } from './default-role-readiness';

describe('DefaultRoleHealthIndicator', () => {
  const defaultRole = { checkReady: jest.fn<Promise<boolean>, []>() };
  const indicator = new DefaultRoleHealthIndicator(
    new HealthIndicatorService(),
    defaultRole as DefaultRoleReadiness,
  );

  it.each([
    [true, 'up'],
    [false, 'down'],
  ])('checkReady %s → %s, no details', async (ready, status) => {
    defaultRole.checkReady.mockResolvedValue(ready);

    await expect(indicator.check('defaultRole')).resolves.toEqual({ defaultRole: { status } });
  });
});
