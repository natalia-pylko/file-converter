import { Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';

import { AuthAudit } from './auth-audit';

const AUDIT_KEY = 'a'.repeat(32);
const EMAIL = 'user@example.com';

describe('AuthAudit', () => {
  const audit = new AuthAudit({ get: () => AUDIT_KEY } as unknown as ConfigService);
  const emailRef = new KeyedHmac(AUDIT_KEY).hash(EMAIL);
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  const logged = (spy: jest.SpyInstance): string => JSON.stringify(spy.mock.calls);

  it('loginSucceeded: event and user id', () => {
    audit.loginSucceeded('uuid-1');

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'login_succeeded', userId: 'uuid-1' }),
    );
  });

  it('refreshSucceeded: event and user id', () => {
    audit.refreshSucceeded('uuid-1');

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'refresh_succeeded', userId: 'uuid-1' }),
    );
  });

  it('loginFailed for a known user: user id and reason', () => {
    audit.loginFailed({ userId: 'uuid-1' }, 'wrong_password');

    expect(warn).toHaveBeenCalledWith({
      message: 'Login failed: wrong_password',
      event: 'login_failed',
      reason: 'wrong_password',
      userId: 'uuid-1',
    });
  });

  it('loginFailed for an unknown email: keyed emailRef, never the email', () => {
    audit.loginFailed({ email: EMAIL }, 'unknown_email');

    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ emailRef }));
    expect(logged(warn)).not.toContain(EMAIL);
  });

  it('loginRateLimited: emailRef and seconds, never the email', () => {
    audit.loginRateLimited(EMAIL, 900);

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'login_rate_limited', emailRef, retryAfterSeconds: 900 }),
    );
    expect(logged(warn)).not.toContain(EMAIL);
  });

  it('logout: event only', () => {
    audit.logout();

    expect(log).toHaveBeenCalledWith({ message: 'Logout', event: 'logout' });
  });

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

  describe('login challenge', () => {
    const ref = { userId: 'uuid-1', attemptId: 'attempt-1', method: ConfirmationMethod.Otp };

    it('challengeCreated: event, user, attempt and method', () => {
      audit.challengeCreated(ref);

      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'login_challenge_created', ...ref }),
      );
    });

    it('challengeResent: event, user, attempt and method', () => {
      audit.challengeResent(ref);

      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'login_challenge_resent', ...ref }),
      );
    });

    it('challengeConfirmed: event, user, attempt and method', () => {
      audit.challengeConfirmed(ref);

      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'login_challenge_confirmed', ...ref }),
      );
    });

    it('challengeRejected for an unknown attempt: only its id', () => {
      audit.challengeRejected('not_found', { attemptId: 'attempt-x' });

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'not_found', attemptId: 'attempt-x' }),
      );
      expect(logged(warn)).not.toContain('userId');
    });

    it('challengeRejected: a warning with the reason', () => {
      audit.challengeRejected('cooldown', ref);

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'login_challenge_rejected', reason: 'cooldown', ...ref }),
      );
    });

    it('challengeEmailFailed: an error with the code only', () => {
      audit.challengeEmailFailed(ref, 'ECONNECTION');

      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'login_challenge_email_failed',
          errorCode: 'ECONNECTION',
          ...ref,
        }),
      );
    });
  });
});
