import { HealthIndicatorService } from '@nestjs/terminus';

import type { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';

import { UserDataHealthIndicator } from './user-data.health';

describe('UserDataHealthIndicator', () => {
  const coverage = { tablesWithoutEraser: jest.fn<readonly string[], []>() };
  const indicator = new UserDataHealthIndicator(
    new HealthIndicatorService(),
    coverage as unknown as UserDataCoverageCheck,
  );

  it('is up when all user data is covered', () => {
    coverage.tablesWithoutEraser.mockReturnValue([]);

    expect(indicator.check('userData')).toEqual({ userData: { status: 'up' } });
  });

  it('is down with the number of problems and no table names', () => {
    coverage.tablesWithoutEraser.mockReturnValue(['secret_avatars', 'secret_notes']);

    const result = indicator.check('userData');

    expect(result).toEqual({ userData: { status: 'down', problems: 2 } });
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});
