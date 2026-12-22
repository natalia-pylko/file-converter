import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';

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
