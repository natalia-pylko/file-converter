import { ForbiddenException } from '@nestjs/common';

import { codedErrorBody } from '../errors/error-response.dto';

/** 403 for an untrusted origin or a missing CSRF header: one answer for both. */
export class CsrfRejectedException extends ForbiddenException {
  constructor() {
    super(codedErrorBody(403, 'Forbidden', 'Cross-origin request rejected', 'csrf_rejected'));
  }
}
