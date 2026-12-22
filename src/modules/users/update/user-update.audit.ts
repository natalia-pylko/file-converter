import { Injectable, Logger } from '@nestjs/common';

import type { UserStatus } from '../user-status.enum';
import type { UpdateLogFields, UpdateRejection } from './user-update.types';

/** Field names, never their old or new values (no email, display name). `requestId` comes from AppLogger. */
@Injectable()
export class UserUpdateAudit {
  private readonly logger = new Logger('Users');

  updated(fields: UpdateLogFields): void {
    this.logger.log({
      message: `Profile updated: ${fields.operation}`,
      event: 'users_updated',
      result: 'ok',
      ...fields,
    });
  }

  /** Every value already matched: 200 without a write. */
  unchanged(fields: UpdateLogFields): void {
    this.logger.log({
      message: `Profile unchanged: ${fields.operation}`,
      event: 'users_update_noop',
      result: 'noop',
      ...fields,
    });
  }

  statusChanged(from: UserStatus, to: UserStatus, fields: UpdateLogFields): void {
    this.logger.log({
      message: `User status ${from} -> ${to}`,
      event: 'users_status_changed',
      result: 'ok',
      from,
      to,
      ...fields,
    });
  }

  rejected(reason: UpdateRejection, fields: UpdateLogFields): void {
    this.logger.warn({
      message: `Profile update rejected (${reason}): ${fields.operation}`,
      event: 'users_update_rejected',
      result: reason,
      ...fields,
    });
  }

  rateLimited(fields: UpdateLogFields): void {
    this.logger.warn({
      message: `Update rate limited: ${fields.operation}`,
      event: 'users_update_rate_limited',
      result: 'rate_limited',
      ...fields,
    });
  }

  unavailable(fields: UpdateLogFields): void {
    this.logger.error({
      message: `Update unavailable: database on ${fields.operation}`,
      event: 'users_update_unavailable',
      result: 'unavailable',
      dependency: 'database',
      ...fields,
    });
  }
}
