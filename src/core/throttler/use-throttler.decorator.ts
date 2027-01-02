import { ExecutionContext, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const USE_THROTTLERS = 'throttler:use';
const reflector = new Reflector();

/** The global per-IP limit on every route (THROTTLE_GLOBAL_*); its header is plain `Retry-After`. */
export const GLOBAL_THROTTLER = 'default';

/** Named rate limits configured in ThrottlerModule. */
export enum ThrottlerName {
  /** POST /auth/register: THROTTLE_REGISTER_TTL / THROTTLE_REGISTER_LIMIT. */
  Register = 'register',
  /** POST /auth/register/resend and /auth/login/resend (separate counters): THROTTLE_RESEND_TTL / THROTTLE_RESEND_LIMIT. */
  Resend = 'resend',
  /** POST /auth/register/confirm and /auth/login/confirm (separate counters): THROTTLE_CONFIRM_TTL / THROTTLE_CONFIRM_LIMIT. */
  Confirm = 'confirm',
  /** POST /auth/login: THROTTLE_LOGIN_TTL / THROTTLE_LOGIN_LIMIT. */
  Login = 'login',
  /** POST /auth/refresh: THROTTLE_REFRESH_TTL / THROTTLE_REFRESH_LIMIT. */
  Refresh = 'refresh',
  /** GET /users/:userId/deletion-status: THROTTLE_DELETION_STATUS_TTL / THROTTLE_DELETION_STATUS_LIMIT. */
  DeletionStatus = 'deletionStatus',
  /** GET /admin/users: THROTTLE_USER_LIST_TTL / THROTTLE_USER_LIST_IP_LIMIT; the per-user limit is UserListLimiter. */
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
