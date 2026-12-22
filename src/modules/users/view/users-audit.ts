import { Injectable, Logger } from '@nestjs/common';

import type { UserReadKind } from './user-read.limiter';

export interface ReadLogFields {
  actorUserId: string;
  operation: string;
  kind: UserReadKind;
  /** Only after the actor passed the permission checks: a refusal before the lookup never names a target. */
  targetUserId?: string;
  durationMs?: number;
}

/** Ids and names only: never email, display name, photo URL or key, tokens or the roles. `requestId` comes from AppLogger. */
@Injectable()
export class UsersAudit {
  private readonly logger = new Logger('Users');

  /** A permitted read of someone else's profile or photo. */
  foreignRead(fields: ReadLogFields): void {
    this.logger.log({
      message: `Foreign read: ${fields.operation}`,
      event: 'users_foreign_read',
      result: 'ok',
      ...fields,
    });
  }

  /** 404 after the actor was allowed to look. */
  notFound(fields: ReadLogFields): void {
    this.logger.warn({
      message: `Read target not found: ${fields.operation}`,
      event: 'users_read_not_found',
      result: 'not_found',
      ...fields,
    });
  }

  rateLimited(fields: ReadLogFields): void {
    this.logger.warn({
      message: `Read rate limited: ${fields.operation}`,
      event: 'users_read_rate_limited',
      result: 'rate_limited',
      ...fields,
    });
  }

  unavailable(dependency: 'database' | 'storage', fields: ReadLogFields): void {
    this.logger.error({
      message: `Read unavailable: ${dependency} on ${fields.operation}`,
      event: 'users_read_unavailable',
      result: 'unavailable',
      dependency,
      ...fields,
    });
  }

  /** The row has a photo key but the object is missing: data and storage disagree. */
  photoInconsistent(fields: ReadLogFields): void {
    this.logger.error({
      message: `Photo row and storage disagree: ${fields.operation}`,
      event: 'users_photo_inconsistent',
      result: 'inconsistent',
      ...fields,
    });
  }
}
