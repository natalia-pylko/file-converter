import { Injectable, Logger } from '@nestjs/common';

import type { DeletionAcceptResult, DeletionRejection } from './deletion.types';

const OPERATION = 'admin_deletion';

/** Course 3.1.6: no user id, job id or email — the operation and the result only. */
@Injectable()
export class DeletionAudit {
  private readonly logger = new Logger('Users');

  accepted(result: DeletionAcceptResult): void {
    this.logger.log({
      message: `User deletion ${result}`,
      event: 'users_deletion_accepted',
      operation: OPERATION,
      result,
    });
  }

  rejected(result: DeletionRejection): void {
    this.logger.warn({
      message: `User deletion rejected (${result})`,
      event: 'users_deletion_rejected',
      operation: OPERATION,
      result,
    });
  }

  inconsistent(): void {
    this.logger.error({
      message: 'User deletion state is inconsistent: marked for deletion without a job',
      event: 'users_deletion_inconsistent',
      operation: OPERATION,
      result: 'inconsistent',
    });
  }
}
