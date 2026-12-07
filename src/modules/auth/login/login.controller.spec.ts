import type { FastifyReply } from 'fastify';

import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { LoginController } from './login.controller';
import { LoginService } from './login.service';

describe('LoginController', () => {
  const pair = { accessToken: 'a', refreshToken: 'r' };
  const reply = {} as FastifyReply;
  const loginService = { login: jest.fn() };
  const cookies = { set: jest.fn(), clear: jest.fn() };
  const audit = { logout: jest.fn() };
  const controller = new LoginController(
    loginService as unknown as LoginService,
    cookies as unknown as AuthCookies,
    audit as unknown as AuthAudit,
  );

  beforeEach(() => jest.resetAllMocks());

  it('login passes the client IP and sets cookies only after the pair is issued', async () => {
    loginService.login.mockResolvedValue(pair);
    const dto = { email: 'user@example.com', password: 'Secret123' };

    await controller.login(dto, '10.0.0.1', reply);

    expect(loginService.login).toHaveBeenCalledWith(dto, '10.0.0.1');
    expect(cookies.set).toHaveBeenCalledWith(reply, pair);
  });

  it('login sets no cookies when the service fails', async () => {
    loginService.login.mockRejectedValue(new Error('x'));

    await expect(
      controller.login({ email: 'user@example.com', password: 'x' }, '10.0.0.1', reply),
    ).rejects.toThrow('x');
    expect(cookies.set).not.toHaveBeenCalled();
  });

  it('logout clears both cookies and logs the event', () => {
    controller.logout(reply);

    expect(cookies.clear).toHaveBeenCalledWith(reply);
    expect(audit.logout).toHaveBeenCalled();
  });
});
