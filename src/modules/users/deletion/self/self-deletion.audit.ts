import { Injectable, Logger } from '@nestjs/common';

import type { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { errorFieldsOf } from '@/core/logging/error-fields';
import { stackFramesOf } from '@/core/logging/stack-frames';

import type { SelfDeletionLogReason } from './self-deletion.types';

const OPERATION = 'self_deletion_challenge';

/** Course 3.1.6, 1.5: method and reason only, never an id, email, code, token or HMAC. */
@Injectable()
export class SelfDeletionAudit {
  private readonly logger = new Logger('Users');

  created(method: ConfirmationMethod): void {
    this.logger.log({
      message: 'Self deletion challenge created',
      event: 'users_self_deletion_challenge_created',
      operation: OPERATION,
      result: 'created',
      method,
    });
  }

  resent(method: ConfirmationMethod): void {
    this.logger.log({
      message: 'Self deletion letter resent',
      event: 'users_self_deletion_challenge_resent',
      operation: OPERATION,
      result: 'resent',
      method,
    });
  }

  rejected(reason: SelfDeletionLogReason): void {
    this.logger.warn({
      message: `Self deletion rejected: ${reason}`,
      event: 'users_self_deletion_rejected',
      operation: OPERATION,
      result: 'rejected',
      reason,
    });
  }

  letterFailed(method: ConfirmationMethod, errorCode?: string): void {
    this.logger.error({
      message: 'Self deletion letter failed',
      event: 'users_self_deletion_letter_failed',
      operation: OPERATION,
      result: 'failed',
      method,
      ...(errorCode && { errorCode }),
    });
  }

  /** No letter went out; a lost COMMIT leaves the row unknown. No error message: it may hold SQL values. */
  challengeFailed(error: unknown): void {
    const stack = stackFramesOf(error);
    this.logger.error(
      {
        message: 'Self deletion challenge failed, it may not be saved',
        event: 'users_self_deletion_challenge_failed',
        operation: OPERATION,
        result: 'failed',
        ...errorFieldsOf(error),
      },
      ...(stack ? [stack] : []),
    );
  }
}
