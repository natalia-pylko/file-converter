import type { FastifyReply, FastifyRequest } from 'fastify';

import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { SessionService } from '@/modules/auth/session/session.service';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { LoginConfirmationService } from './confirmation/login-confirmation.service';
import { LoginController } from './login.controller';
import { LoginService } from './login.service';

describe('LoginController', () => {
  const pair = { accessToken: 'a', refreshToken: 'r' };
  const reply = { status: jest.fn() };
  const asReply = reply as unknown as FastifyReply;
  const loginService = { login: jest.fn() };
  const sessions = { refresh: jest.fn() };
  const cookies = { set: jest.fn(), clear: jest.fn(), read: jest.fn() };
  const audit = { logout: jest.fn() };
  const confirmation = { confirm: jest.fn(), resend: jest.fn() };
  const controller = new LoginController(
    loginService as unknown as LoginService,
    sessions as unknown as SessionService,
    cookies as unknown as AuthCookies,
    audit as unknown as AuthAudit,
    confirmation as unknown as LoginConfirmationService,
  );

  beforeEach(() => jest.resetAllMocks());

  it('login passes the client IP and sets cookies only after the pair is issued', async () => {
    loginService.login.mockResolvedValue({ kind: 'tokens', pair });
    const dto = { email: 'user@example.com', password: 'Secret123' };

    await expect(controller.login(dto, '10.0.0.1', asReply)).resolves.toBeUndefined();

    expect(loginService.login).toHaveBeenCalledWith(dto, '10.0.0.1');
    expect(cookies.set).toHaveBeenCalledWith(asReply, pair);
    expect(reply.status).not.toHaveBeenCalled();
  });

  it('login with an email step: 202 and the body, no cookies', async () => {
    const response = { confirmationRequired: true, attemptId: 'attempt-1' };
    loginService.login.mockResolvedValue({ kind: 'confirmation', response });

    await expect(
      controller.login({ email: 'user@example.com', password: 'x' }, '10.0.0.1', asReply),
    ).resolves.toBe(response);
    expect(reply.status).toHaveBeenCalledWith(202);
    expect(cookies.set).not.toHaveBeenCalled();
  });

  it('login sets no cookies when the service fails', async () => {
    loginService.login.mockRejectedValue(new Error('x'));

    await expect(
      controller.login({ email: 'user@example.com', password: 'x' }, '10.0.0.1', asReply),
    ).rejects.toThrow('x');
    expect(cookies.set).not.toHaveBeenCalled();
  });

  it('confirmLogin sets the pair from the confirmed attempt', async () => {
    const body = { attemptId: 'attempt-1', code: '004217' };
    confirmation.confirm.mockResolvedValue(pair);

    await expect(controller.confirmLogin(body, asReply)).resolves.toBeUndefined();

    expect(confirmation.confirm).toHaveBeenCalledWith(body);
    expect(cookies.set).toHaveBeenCalledWith(asReply, pair);
  });

  it('confirmLogin sets no cookies when the attempt is rejected', async () => {
    confirmation.confirm.mockRejectedValue(new Error('400'));

    await expect(controller.confirmLogin({ token: 'x' }, asReply)).rejects.toThrow('400');
    expect(cookies.set).not.toHaveBeenCalled();
  });

  it('resendLogin passes the attempt id and returns the 202 body, no cookies', async () => {
    const response = { attemptId: 'attempt-1', resendAfterSeconds: 60 };
    confirmation.resend.mockResolvedValue(response);

    await expect(controller.resendLogin({ attemptId: 'attempt-1' })).resolves.toBe(response);
    expect(confirmation.resend).toHaveBeenCalledWith('attempt-1');
    expect(cookies.set).not.toHaveBeenCalled();
  });

  it('refresh reads the token only from the refresh cookie and sets the new pair', async () => {
    const request = {} as FastifyRequest;
    cookies.read.mockReturnValue('old-refresh');
    sessions.refresh.mockResolvedValue(pair);

    await controller.refresh(request, asReply);

    expect(cookies.read).toHaveBeenCalledWith(request, 'refresh');
    expect(sessions.refresh).toHaveBeenCalledWith('old-refresh');
    expect(cookies.set).toHaveBeenCalledWith(asReply, pair);
  });

  it('refresh touches no cookie when the session is rejected', async () => {
    sessions.refresh.mockRejectedValue(new Error('401'));

    await expect(controller.refresh({} as FastifyRequest, asReply)).rejects.toThrow('401');
    expect(cookies.set).not.toHaveBeenCalled();
    expect(cookies.clear).not.toHaveBeenCalled();
  });

  it('logout clears both cookies and logs the event', () => {
    controller.logout(asReply);

    expect(cookies.clear).toHaveBeenCalledWith(asReply);
    expect(audit.logout).toHaveBeenCalled();
  });
});
