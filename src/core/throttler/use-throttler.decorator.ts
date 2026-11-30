import { ExecutionContext, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const USE_THROTTLERS = 'throttler:use';
const reflector = new Reflector();

/** Named rate limits configured in ThrottlerModule. */
export enum ThrottlerName {
  /** POST /auth/register: THROTTLE_REGISTER_TTL / THROTTLE_REGISTER_LIMIT. */
  Register = 'register',
  /** POST /auth/register/resend: THROTTLE_RESEND_TTL / THROTTLE_RESEND_LIMIT. */
  Resend = 'resend',
  /** POST /auth/register/confirm: THROTTLE_CONFIRM_TTL / THROTTLE_CONFIRM_LIMIT. */
  Confirm = 'confirm',
}

/**
 * Turns on extra named rate limits for a handler, on top of the global one.
 * Named limits are opt-in: without this decorator they are skipped.
 */
export const UseThrottler = (...names: ThrottlerName[]) => SetMetadata(USE_THROTTLERS, names);

/** `skipIf` for a named throttler: skip unless the handler opted in with @UseThrottler(name). */
export const skipUnlessUsed =
  (name: ThrottlerName) =>
  (context: ExecutionContext): boolean => {
    const names = reflector.get<ThrottlerName[] | undefined>(USE_THROTTLERS, context.getHandler());
    return !names?.includes(name);
  };
