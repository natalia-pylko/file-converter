import { Logger } from '@nestjs/common';

import { AuthAudit } from './auth-audit';

describe('AuthAudit', () => {
  const audit = new AuthAudit();
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('sessionRejected: event name, token type, category and user id', () => {
    audit.sessionRejected('access', 'user_inactive', 'uuid-1');

    expect(warn).toHaveBeenCalledWith({
      message: 'Session rejected: access token, user_inactive',
      event: 'session_rejected',
      tokenUse: 'access',
      reason: 'user_inactive',
      userId: 'uuid-1',
    });
  });

  it('sessionRejected without a known user has no userId field', () => {
    audit.sessionRejected('refresh', 'missing');

    const [event] = warn.mock.calls[0] as [object];
    expect(event).not.toHaveProperty('userId');
  });

  it('tokenSigningFailed is an error with the code only', () => {
    audit.tokenSigningFailed('uuid-1', 'ERR_X');

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'token_signing_failed',
        userId: 'uuid-1',
        errorCode: 'ERR_X',
      }),
    );
  });
});
