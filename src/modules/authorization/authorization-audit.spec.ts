import { Logger } from '@nestjs/common';

import { AuthorizationAudit } from './authorization-audit';

describe('AuthorizationAudit.unavailable', () => {
  const audit = new AuthorizationAudit();
  let error: jest.SpyInstance;

  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('a dependency outage: the category only, no stack', () => {
    audit.unavailable('rbac_version', 'Users.read', 'u1');

    expect(error).toHaveBeenCalledWith({
      message: 'Access check unavailable: rbac_version on Users.read',
      event: 'authorization_unavailable',
      dependency: 'rbac_version',
      operation: 'Users.read',
      actorUserId: 'u1',
    });
  });

  it('a bug behind the 503: its name and stack, so it can still be found', () => {
    const bug = new TypeError('boom');

    audit.unavailable('policy', 'Users.read', 'u1', bug);

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ dependency: 'policy', errorName: 'TypeError' }),
      bug.stack,
    );
  });
});
