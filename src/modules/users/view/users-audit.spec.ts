import { Logger } from '@nestjs/common';

import { UsersAudit } from './users-audit';

describe('UsersAudit', () => {
  const audit = new UsersAudit();
  const fields = {
    actorUserId: 'u1',
    operation: 'UserViewController.getProfile',
    kind: 'foreign' as const,
    targetUserId: 'u2',
    durationMs: 12,
  };
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('a permitted foreign read: info, ids and the operation', () => {
    audit.foreignRead(fields);

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'users_foreign_read', ...fields }),
    );
  });

  it('404 after the lookup and 429 are warnings', () => {
    audit.notFound(fields);
    audit.rateLimited({ actorUserId: 'u1', operation: 'Op.run', kind: 'own' });

    expect(warn).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ event: 'users_read_not_found' }),
    );
    expect(warn).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ event: 'users_read_rate_limited', kind: 'own' }),
    );
  });

  it('a dependency outage and a photo/storage mismatch are errors with the category', () => {
    audit.unavailable('storage', fields);
    audit.photoInconsistent(fields);

    expect(error).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ event: 'users_read_unavailable', dependency: 'storage' }),
    );
    expect(error).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ event: 'users_photo_inconsistent' }),
    );
  });

  it('events carry no email, name, photo address or key fields', () => {
    audit.foreignRead(fields);
    audit.notFound(fields);
    audit.rateLimited(fields);
    audit.unavailable('database', fields);
    audit.photoInconsistent(fields);

    const logged = JSON.stringify([log, warn, error].flatMap((spy) => spy.mock.calls as unknown[]));
    for (const forbidden of ['email', 'displayName', 'photoUrl', 'photoKey', 'photo_key']) {
      expect(logged).not.toContain(forbidden);
    }
  });
});
