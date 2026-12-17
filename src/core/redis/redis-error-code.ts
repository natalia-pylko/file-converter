import { errorCodeOf } from '@/core/logging/error-code';

// ioredis errors without a code (offline queue, OOM reply, command timeout) are told apart by name.
export function redisErrorCode(error: unknown): string | undefined {
  return errorCodeOf(error) ?? (error instanceof Error ? error.name : undefined);
}
