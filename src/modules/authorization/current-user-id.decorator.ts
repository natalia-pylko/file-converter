import { ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

export const currentUserId = (_data: unknown, context: ExecutionContext): string => {
  const { userId } = context.switchToHttp().getRequest<FastifyRequest>();
  if (!userId) {
    throw new Error(
      '@CurrentUserId() needs @RequirePermission() on the route; on @ReceiptAccess() use @OptionalCurrentUserId()',
    );
  }
  return userId;
};

export const CurrentUserId = createParamDecorator(currentUserId);
