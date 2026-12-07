import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { TokenService } from '@/modules/auth/tokens/token.service';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { SessionService } from './session.service';

const USER_ID = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';

describe('SessionService', () => {
  const tokens = { verify: jest.fn(), issuePair: jest.fn() };
  const users = { findStatusById: jest.fn() };
  const audit = { sessionRejected: jest.fn(), refreshSucceeded: jest.fn() };
  const service = new SessionService(
    tokens as unknown as TokenService,
    users as unknown as UsersService,
    audit as unknown as AuthAudit,
  );

  beforeEach(() => jest.clearAllMocks());

  it('returns the user id for a valid token of an active user', async () => {
    tokens.verify.mockResolvedValue({ ok: true, userId: USER_ID });
    users.findStatusById.mockResolvedValue({ id: USER_ID, status: UserStatus.Active });

    await expect(service.authenticate('jwt', 'access')).resolves.toBe(USER_ID);
    expect(tokens.verify).toHaveBeenCalledWith('jwt', 'access');
    expect(audit.sessionRejected).not.toHaveBeenCalled();
  });

  it('rejects a bad token with 401 and logs the category, without reading the DB', async () => {
    tokens.verify.mockResolvedValue({ ok: false, reason: 'expired' });

    await expect(service.authenticate('jwt', 'refresh')).rejects.toBeInstanceOf(
      InvalidSessionException,
    );
    expect(audit.sessionRejected).toHaveBeenCalledWith('refresh', 'expired');
    expect(users.findStatusById).not.toHaveBeenCalled();
  });

  it.each([
    ['a pending user', { id: USER_ID, status: UserStatus.Pending }],
    ['a deleted (missing) user', null],
  ])('rejects %s with the same 401 (user_inactive in the log)', async (_name, user) => {
    tokens.verify.mockResolvedValue({ ok: true, userId: USER_ID });
    users.findStatusById.mockResolvedValue(user);

    await expect(service.authenticate('jwt', 'access')).rejects.toBeInstanceOf(
      InvalidSessionException,
    );
    expect(audit.sessionRejected).toHaveBeenCalledWith('access', 'user_inactive', USER_ID);
  });

  it('lets a DB error through (the filter turns an outage into 503, not 401)', async () => {
    tokens.verify.mockResolvedValue({ ok: true, userId: USER_ID });
    users.findStatusById.mockRejectedValue(new Error('connection terminated'));

    await expect(service.authenticate('jwt', 'access')).rejects.toThrow('connection terminated');
  });

  describe('refresh', () => {
    const pair = { accessToken: 'new-access', refreshToken: 'new-refresh' };

    it('checks the token as a refresh token, issues a new pair and logs success', async () => {
      tokens.verify.mockResolvedValue({ ok: true, userId: USER_ID });
      users.findStatusById.mockResolvedValue({ id: USER_ID, status: UserStatus.Active });
      tokens.issuePair.mockResolvedValue(pair);

      await expect(service.refresh('jwt')).resolves.toBe(pair);
      expect(tokens.verify).toHaveBeenCalledWith('jwt', 'refresh');
      expect(tokens.issuePair).toHaveBeenCalledWith(USER_ID);
      expect(audit.refreshSucceeded).toHaveBeenCalledWith(USER_ID);
    });

    it('issues nothing for an invalid session', async () => {
      tokens.verify.mockResolvedValue({ ok: false, reason: 'missing' });

      await expect(service.refresh(undefined)).rejects.toBeInstanceOf(InvalidSessionException);
      expect(audit.sessionRejected).toHaveBeenCalledWith('refresh', 'missing');
      expect(tokens.issuePair).not.toHaveBeenCalled();
      expect(audit.refreshSucceeded).not.toHaveBeenCalled();
    });

    it('logs no success when signing fails (TokenService answers 503)', async () => {
      tokens.verify.mockResolvedValue({ ok: true, userId: USER_ID });
      users.findStatusById.mockResolvedValue({ id: USER_ID, status: UserStatus.Active });
      tokens.issuePair.mockRejectedValue(new Error('signing failed'));

      await expect(service.refresh('jwt')).rejects.toThrow('signing failed');
      expect(audit.refreshSucceeded).not.toHaveBeenCalled();
    });
  });

  it('the 401 body has the invalid_session code', () => {
    expect(new InvalidSessionException().getResponse()).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Session is invalid or expired',
      code: 'invalid_session',
    });
  });
});
