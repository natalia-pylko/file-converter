import { ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

// Set only when the guard took the session branch (no receipt header);
// undefined: the handler must verify the receipt itself.
export const optionalCurrentUserId = (
  _data: unknown,
  context: ExecutionContext,
): string | undefined => context.switchToHttp().getRequest<FastifyRequest>().userId;

export const OptionalCurrentUserId = createParamDecorator(optionalCurrentUserId);
