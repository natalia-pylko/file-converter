import { ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

// Set only when the guard admitted by session. undefined: the request came in by a receipt or by a
// replay header, so the handler must check that header itself.
export const optionalCurrentUserId = (
  _data: unknown,
  context: ExecutionContext,
): string | undefined => context.switchToHttp().getRequest<FastifyRequest>().userId;

export const OptionalCurrentUserId = createParamDecorator(optionalCurrentUserId);
