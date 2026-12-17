import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';

// No permission, role or resource names in the body: the client learns only the code.

// Not `invalid_session`: that code makes the client refresh, and a refresh brings no receipt.
export class ReceiptRequiredException extends UnauthorizedException {
  constructor() {
    super(codedErrorBody(401, 'Unauthorized', 'A receipt is required', 'receipt_required'));
  }
}

export class PermissionDeniedException extends ForbiddenException {
  constructor() {
    super(codedErrorBody(403, 'Forbidden', 'Not allowed', 'permission_denied'));
  }
}

export class OwnershipDeniedException extends ForbiddenException {
  constructor() {
    super(codedErrorBody(403, 'Forbidden', 'Not allowed for this resource', 'ownership_denied'));
  }
}

export class AuthorizationUnavailableException extends ServiceUnavailableException {
  constructor(options?: { cause?: unknown }) {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'Access cannot be checked right now, try again later',
        'authorization_unavailable',
      ),
      options,
    );
  }
}
