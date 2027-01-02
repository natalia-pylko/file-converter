import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { RetryAfterException } from '@/core/http/errors/retry-after.exception';

export class SelfConfirmationRequiredException extends ForbiddenException {
  constructor() {
    super(
      codedErrorBody(
        403,
        'Forbidden',
        'Deleting your own account needs a confirmation',
        'self_confirmation_required',
      ),
    );
  }
}

export class SelfReceiptRequiredException extends ForbiddenException {
  constructor() {
    super(
      codedErrorBody(
        403,
        'Forbidden',
        'A deletion receipt is required for your own account',
        'self_receipt_required',
      ),
    );
  }
}

export class IdempotencyKeyConflictException extends ConflictException {
  constructor() {
    super(
      codedErrorBody(
        409,
        'Conflict',
        'The idempotency key is already used',
        'idempotency_key_conflict',
      ),
    );
  }
}

/** 409: no letter is needed, the account is already being deleted. */
export class DeletionAlreadyStartedException extends ConflictException {
  constructor() {
    super(
      codedErrorBody(
        409,
        'Conflict',
        'The deletion has already started',
        'deletion_already_started',
      ),
    );
  }
}

/** 429: 5 letters per user per hour; `Retry-After` is set by HttpExceptionFilter. */
export class DeletionMailLimitException extends RetryAfterException {
  constructor(retryAfterSeconds: number) {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many deletion letters, try again later',
        'too_many_deletion_letters',
      ),
      retryAfterSeconds,
    );
  }
}

/** 503: the user is marked for deletion but no job exists, so nothing would finish it. */
export class DeletionInconsistentException extends ServiceUnavailableException {
  constructor() {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'Service temporarily unavailable',
        'deletion_inconsistent',
      ),
    );
  }
}

export class DeletionNotFoundException extends NotFoundException {
  constructor() {
    super(codedErrorBody(404, 'Not Found', 'Deletion not found', 'deletion_not_found'));
  }
}

/** 503: some user data has no eraser, so a deletion could not be completed. */
export class DeletionNotReadyException extends ServiceUnavailableException {
  constructor() {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'Service temporarily unavailable',
        'deletion_not_ready',
      ),
    );
  }
}

/** 503: an unexpected failure. After DELETE the outcome may be unknown; a retry with the same key is safe. */
export class DeletionUnavailableException extends ServiceUnavailableException {
  constructor(cause?: unknown) {
    super('Service temporarily unavailable', { cause, description: 'Service Unavailable' });
  }
}
