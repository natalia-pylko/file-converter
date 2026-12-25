import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import {
  InvalidCredentialsException,
  TooManyLoginFailuresException,
} from '@/modules/auth/auth.exceptions';
import { PasswordService } from '@/modules/auth/password/password.service';
import { TokenService } from '@/modules/auth/tokens/token.service';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { LoginConfirmationService } from './confirmation/login-confirmation.service';
import { LoginConfirmationSettings } from './confirmation/login-confirmation-settings';
import { FailedLoginLimiter } from './failed-login-limiter';
import { LoginService } from './login.service';

describe('LoginService', () => {
  const dto = { email: 'user@example.com', password: 'Secret123' };
  const ip = '10.0.0.1';
  const pair = { accessToken: 'a', refreshToken: 'r' };
  const activeUser = { id: 'uuid-1', status: UserStatus.Active, passwordHash: '$argon2id$x' };

  const users = { findForLogin: jest.fn() };
  const passwords = { verifyOrDummy: jest.fn() };
  const tokens = { issuePair: jest.fn() };
  const failures = {
    reserveAttempt: jest.fn(),
    clearFailures: jest.fn(),
    releaseAttempt: jest.fn(),
  };
  const audit = { loginSucceeded: jest.fn(), loginFailed: jest.fn(), loginRateLimited: jest.fn() };
  const confirmationSettings = { enabled: false };
  const confirmation = { start: jest.fn() };
  const accepted = { confirmationRequired: true, attemptId: 'attempt-1' };
  const slot = { attemptId: 'failure-1' };

  const service = new LoginService(
    users as unknown as UsersService,
    passwords as unknown as PasswordService,
    tokens as unknown as TokenService,
    failures as unknown as FailedLoginLimiter,
    audit as unknown as AuthAudit,
    confirmationSettings as unknown as LoginConfirmationSettings,
    confirmation as unknown as LoginConfirmationService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    failures.reserveAttempt.mockResolvedValue(slot);
    failures.clearFailures.mockResolvedValue(undefined);
    failures.releaseAttempt.mockResolvedValue(undefined);
    users.findForLogin.mockResolvedValue(activeUser);
    passwords.verifyOrDummy.mockResolvedValue(true);
    tokens.issuePair.mockResolvedValue(pair);
    confirmation.start.mockResolvedValue(accepted);
    confirmationSettings.enabled = false;
  });

  it('active user, right password: clears the failures, issues a pair, logs success', async () => {
    await expect(service.login(dto, ip)).resolves.toEqual({ kind: 'tokens', pair });

    expect(passwords.verifyOrDummy).toHaveBeenCalledWith(activeUser.passwordHash, dto.password);
    expect(failures.clearFailures).toHaveBeenCalledWith(dto.email, ip);
    expect(tokens.issuePair).toHaveBeenCalledWith('uuid-1');
    expect(audit.loginSucceeded).toHaveBeenCalledWith('uuid-1');
  });

  it('blocked pair: 429 before the DB and argon2', async () => {
    failures.reserveAttempt.mockResolvedValue({ blockedForSeconds: 120 });

    const error = await service.login(dto, ip).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TooManyLoginFailuresException);
    expect((error as TooManyLoginFailuresException).retryAfterSeconds).toBe(120);
    expect(audit.loginRateLimited).toHaveBeenCalledWith(dto.email, 120);
    expect(users.findForLogin).not.toHaveBeenCalled();
    expect(passwords.verifyOrDummy).not.toHaveBeenCalled();
  });

  it('unknown email: still checks a (dummy) hash, logs by email, 401', async () => {
    users.findForLogin.mockResolvedValue(null);
    passwords.verifyOrDummy.mockResolvedValue(false);

    await expect(service.login(dto, ip)).rejects.toBeInstanceOf(InvalidCredentialsException);
    expect(passwords.verifyOrDummy).toHaveBeenCalledWith(undefined, dto.password);
    expect(audit.loginFailed).toHaveBeenCalledWith({ email: dto.email }, 'unknown_email');
  });

  it('wrong password: 401, the failure stays counted', async () => {
    passwords.verifyOrDummy.mockResolvedValue(false);

    await expect(service.login(dto, ip)).rejects.toBeInstanceOf(InvalidCredentialsException);
    expect(audit.loginFailed).toHaveBeenCalledWith({ userId: 'uuid-1' }, 'wrong_password');
    expect(failures.clearFailures).not.toHaveBeenCalled();
    expect(failures.releaseAttempt).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the DB is down',
      () => users.findForLogin.mockRejectedValue(new Error('connection terminated')),
    ],
    ['argon2 fails', () => passwords.verifyOrDummy.mockRejectedValue(new Error('argon2'))],
  ])('%s: the attempt is released, so a 503 does not lock the user out', async (_case, fail) => {
    fail();

    await expect(service.login(dto, ip)).rejects.toThrow();
    expect(failures.releaseAttempt).toHaveBeenCalledWith(dto.email, ip, slot.attemptId);
    expect(audit.loginFailed).not.toHaveBeenCalled();
  });

  it('Redis down before the check: 503 before the DB and argon2', async () => {
    failures.reserveAttempt.mockRejectedValue(new RedisUnavailableException());

    await expect(service.login(dto, ip)).rejects.toBeInstanceOf(RedisUnavailableException);
    expect(users.findForLogin).not.toHaveBeenCalled();
    expect(passwords.verifyOrDummy).not.toHaveBeenCalled();
  });

  it('releaseAttempt fails too: the original error goes out, not the Redis one', async () => {
    const dbDown = new Error('connection terminated');
    users.findForLogin.mockRejectedValue(dbDown);
    failures.releaseAttempt.mockRejectedValue(new RedisUnavailableException());

    await expect(service.login(dto, ip)).rejects.toBe(dbDown);
  });

  it('Redis down when clearing the pair after a right password: 503, no tokens', async () => {
    failures.clearFailures.mockRejectedValue(new RedisUnavailableException());

    await expect(service.login(dto, ip)).rejects.toBeInstanceOf(RedisUnavailableException);
    expect(tokens.issuePair).not.toHaveBeenCalled();
    expect(failures.releaseAttempt).toHaveBeenCalledWith(dto.email, ip, slot.attemptId);
  });

  it('right password but not active: the same 401, no tokens', async () => {
    users.findForLogin.mockResolvedValue({ ...activeUser, status: UserStatus.Pending });

    await expect(service.login(dto, ip)).rejects.toBeInstanceOf(InvalidCredentialsException);
    expect(audit.loginFailed).toHaveBeenCalledWith({ userId: 'uuid-1' }, 'user_inactive');
    expect(tokens.issuePair).not.toHaveBeenCalled();
  });

  describe('email confirmation on', () => {
    beforeEach(() => {
      confirmationSettings.enabled = true;
    });

    it('right password: an email step instead of tokens; the failures are cleared', async () => {
      await expect(service.login(dto, ip)).resolves.toEqual({
        kind: 'confirmation',
        response: accepted,
      });

      expect(confirmation.start).toHaveBeenCalledWith('uuid-1', dto.email);
      expect(failures.clearFailures).toHaveBeenCalledWith(dto.email, ip);
      expect(tokens.issuePair).not.toHaveBeenCalled();
      expect(audit.loginSucceeded).not.toHaveBeenCalled();
    });

    it('wrong password: 401 and no letter', async () => {
      passwords.verifyOrDummy.mockResolvedValue(false);

      await expect(service.login(dto, ip)).rejects.toBeInstanceOf(InvalidCredentialsException);
      expect(confirmation.start).not.toHaveBeenCalled();
    });
  });
});
