import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/error-response.dto';

// No permission, role or resource names in the body: the client learns only the code.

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
  constructor() {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'Access cannot be checked right now, try again later',
        'authorization_unavailable',
      ),
    );
  }
}
