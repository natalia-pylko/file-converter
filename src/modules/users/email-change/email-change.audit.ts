import { Injectable, Logger } from '@nestjs/common';

import type { EmailChangeLogFields, EmailChangeLogReason } from './email-change.types';

/** Ids, method and reasons only: never the old or new email, code, token or HMAC (course 1.5). */
@Injectable()
export class EmailChangeAudit {
  private readonly logger = new Logger('Users');

  created(fields: EmailChangeLogFields): void {
    this.logger.log({ message: 'Email change started', event: 'email_change_created', ...fields });
  }

  resent(fields: EmailChangeLogFields): void {
    this.logger.log({ message: 'Email change resent', event: 'email_change_resent', ...fields });
  }

  confirmed(fields: EmailChangeLogFields): void {
    this.logger.log({
      message: 'Email changed',
      event: 'email_change_confirmed',
      result: 'ok',
      ...fields,
    });
  }

  rejected(reason: EmailChangeLogReason, fields: Partial<EmailChangeLogFields>): void {
    this.logger.warn({
      message: `Email change rejected: ${reason}`,
      event: 'email_change_rejected',
      result: 'rejected',
      reason,
      ...fields,
    });
  }

  emailFailed(fields: EmailChangeLogFields, errorCode?: string): void {
    this.logger.error({
      message: 'Email change letter failed',
      event: 'email_change_email_failed',
      ...fields,
      ...(errorCode && { errorCode }),
    });
  }
}
