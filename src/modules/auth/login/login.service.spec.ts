import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import {
  InvalidCredentialsException,
  TooManyLoginFailuresException,
} from '@/modules/auth/auth.exceptions';
import { PasswordService } from '@/modules/auth/password/password.service';
import { TokenService } from '@/modules/auth/tokens/token.service';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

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
  const failures = { tryBegin: jest.fn(), succeeded: jest.fn(), release: jest.fn() };
  const audit = { loginSucceeded: jest.fn(), loginFailed: jest.fn(), loginRateLimited: jest.fn() };

  const service = new LoginService(
    users as unknown as UsersService,
    passwords as unknown as PasswordService,
    tokens as unknown as TokenService,
    failures as unknown as FailedLoginLimiter,
    audit as unknown as AuthAudit,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    failures.tryBegin.mockReturnValue(null);
    users.findForLogin.mockResolvedValue(activeUser);
    passwords.verifyOrDummy.mockResolvedValue(true);
    tokens.issuePair.mockResolvedValue(pair);
  });

  it('active user, right password: clears the failures, issues a pair, logs success', async () => {
    await expect(service.login(dto, ip)).resolves.toBe(pair);

    expect(passwords.verifyOrDummy).toHaveBeenCalledWith(activeUser.passwordHash, dto.password);
    expect(failures.succeeded).toHaveBeenCalledWith(dto.email, ip);
    expect(tokens.issuePair).toHaveBeenCalledWith('uuid-1');
    expect(audit.loginSucceeded).toHaveBeenCalledWith('uuid-1');
  });

  it('blocked pair: 429 before the DB and argon2', async () => {
    failures.tryBegin.mockReturnValue(120);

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
    expect(failures.succeeded).not.toHaveBeenCalled();
    expect(failures.release).not.toHaveBeenCalled();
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
    expect(failures.release).toHaveBeenCalledWith(dto.email, ip);
    expect(audit.loginFailed).not.toHaveBeenCalled();
  });

  it('right password but not active: the same 401, no tokens', async () => {
    users.findForLogin.mockResolvedValue({ ...activeUser, status: UserStatus.Pending });

    await expect(service.login(dto, ip)).rejects.toBeInstanceOf(InvalidCredentialsException);
    expect(audit.loginFailed).toHaveBeenCalledWith({ userId: 'uuid-1' }, 'user_inactive');
    expect(tokens.issuePair).not.toHaveBeenCalled();
  });
});
