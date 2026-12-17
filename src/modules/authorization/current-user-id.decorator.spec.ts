import { ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { currentUserId } from './current-user-id.decorator';

const USER_ID = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';

const contextOf = (request: Partial<FastifyRequest>): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

describe('@CurrentUserId()', () => {
  it('returns the user id set by the guard', () => {
    expect(currentUserId(undefined, contextOf({ userId: USER_ID }))).toBe(USER_ID);
  });

  it('fails loudly on a route without a permission', () => {
    expect(() => currentUserId(undefined, contextOf({}))).toThrow('needs @RequirePermission()');
  });
});
