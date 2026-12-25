import { ExecutionContext, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const USE_THROTTLERS = 'throttler:use';
const reflector = new Reflector();

/** The global per-IP limit on every route; its header is plain `Retry-After`. */
export const GLOBAL_THROTTLER = 'default';

/** Named rate limits configured in ThrottlerModule. */
export enum ThrottlerName {
  /** POST /auth/register. */
  Register = 'register',
  /** POST /auth/register/resend and /auth/login/resend (separate counters). */
  Resend = 'resend',
  /** POST /auth/register/confirm and /auth/login/confirm (separate counters). */
  Confirm = 'confirm',
  /** POST /auth/login. */
  Login = 'login',
  /** POST /auth/refresh. */
  Refresh = 'refresh',
  /** GET /users/:userId/deletion-status. */
  DeletionStatus = 'deletionStatus',
  /** GET /admin/users; the per-user limit is UserListLimiter. */
  UserList = 'userList',
}

/** Opt-in named limits on top of the global one; without this decorator they are skipped. */
export const UseThrottler = (...names: ThrottlerName[]) => SetMetadata(USE_THROTTLERS, names);

/** `skipIf` for a named throttler: skip unless the handler opted in with @UseThrottler(name). */
export const skipUnlessUsed =
  (name: ThrottlerName) =>
  (context: ExecutionContext): boolean => {
    const names = reflector.get<ThrottlerName[] | undefined>(USE_THROTTLERS, context.getHandler());
    return !names?.includes(name);
  };
