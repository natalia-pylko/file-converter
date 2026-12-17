import { ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { InvalidSessionException } from '@/modules/auth/auth.exceptions';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { AccessTokenGuard } from './access-token.guard';
import { currentUserId } from './current-user-id.decorator';
import { SessionService } from './session.service';

const USER_ID = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';

const contextOf = (request: Partial<FastifyRequest>): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

describe('AccessTokenGuard', () => {
  const sessions = { authenticate: jest.fn() };
  const cookies = { read: jest.fn() };
  const guard = new AccessTokenGuard(
    sessions as unknown as SessionService,
    cookies as unknown as AuthCookies,
  );

  beforeEach(() => jest.resetAllMocks());

  it('checks the access cookie as an access token and puts the user id on the request', async () => {
    const request: Partial<FastifyRequest> = {};
    cookies.read.mockReturnValue('jwt');
    sessions.authenticate.mockResolvedValue(USER_ID);

    await expect(guard.canActivate(contextOf(request))).resolves.toBe(true);
    expect(cookies.read).toHaveBeenCalledWith(request, 'access');
    expect(sessions.authenticate).toHaveBeenCalledWith('jwt', 'access');
    expect(request.userId).toBe(USER_ID);
  });

  it('lets the 401 through and sets no user id', async () => {
    const request: Partial<FastifyRequest> = {};
    sessions.authenticate.mockRejectedValue(new InvalidSessionException());

    await expect(guard.canActivate(contextOf(request))).rejects.toBeInstanceOf(
      InvalidSessionException,
    );
    expect(request.userId).toBeUndefined();
  });
});

describe('@CurrentUserId()', () => {
  it('returns the user id set by the guard', () => {
    expect(currentUserId(undefined, contextOf({ userId: USER_ID }))).toBe(USER_ID);
  });

  it('fails loudly on a route without the guard', () => {
    expect(() => currentUserId(undefined, contextOf({}))).toThrow('needs @AccessAuth()');
  });
});
