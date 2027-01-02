import { ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { optionalCurrentUserId } from './optional-current-user-id.decorator';

const USER_ID = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';

const contextOf = (request: Partial<FastifyRequest>): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

describe('@OptionalCurrentUserId()', () => {
  it('returns the user id when the guard set one', () => {
    expect(optionalCurrentUserId(undefined, contextOf({ userId: USER_ID }))).toBe(USER_ID);
  });

  it('returns undefined for a request without a session', () => {
    expect(optionalCurrentUserId(undefined, contextOf({}))).toBeUndefined();
  });
});
