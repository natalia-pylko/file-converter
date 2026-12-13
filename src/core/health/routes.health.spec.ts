import { HealthIndicatorService } from '@nestjs/terminus';

import type { RouteAccessCheck } from '@/core/access/route-access.check';
import type { RouteAccessIssue } from '@/core/access/route-access.types';

import { RoutesHealthIndicator } from './routes.health';

describe('RoutesHealthIndicator', () => {
  const routeAccess = { problems: jest.fn<readonly RouteAccessIssue[], []>() };
  const indicator = new RoutesHealthIndicator(
    new HealthIndicatorService(),
    routeAccess as unknown as RouteAccessCheck,
  );

  it('is up when every route has a valid declaration', () => {
    routeAccess.problems.mockReturnValue([]);

    expect(indicator.check('routes')).toEqual({ routes: { status: 'up' } });
  });

  it('is down with the number of problems and no route names', () => {
    routeAccess.problems.mockReturnValue([
      { operation: 'SecretController.forgotten', problem: 'missing' },
      { operation: 'SecretController.mixed', problem: 'public_with_other' },
    ]);

    const result = indicator.check('routes');

    expect(result).toEqual({ routes: { status: 'down', problems: 2 } });
    expect(JSON.stringify(result)).not.toContain('SecretController');
  });
});
