import { HttpException } from '@nestjs/common';

import { isUniqueViolation } from '@/core/database/postgres-errors';

import {
  DeletionUnavailableException,
  IdempotencyKeyConflictException,
} from './deletion.exceptions';
import { DELETION_JOBS_PRIMARY_KEY } from './job/deletion-job.entity';

/** A raw error must not reach the global filter: Nest prints it with the SQL parameters. */
export function toDeletionFailure(error: unknown, report: (error: unknown) => void): HttpException {
  if (isUniqueViolation(error, DELETION_JOBS_PRIMARY_KEY)) {
    return new IdempotencyKeyConflictException();
  }
  if (error instanceof HttpException) {
    return error;
  }
  report(error);
  return new DeletionUnavailableException(error);
}
