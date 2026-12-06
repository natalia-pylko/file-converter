import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/error-response.dto';

// Shared by login, refresh and the access guard; names without the scenario.

/** 401 for any bad access/refresh token or inactive user: the client never learns which check failed. */
export class InvalidSessionException extends UnauthorizedException {
  constructor() {
    super(codedErrorBody(401, 'Unauthorized', 'Session is invalid or expired', 'invalid_session'));
  }
}

/** 503: a token could not be signed; no cookie is set, the client may retry. */
export class TokenSigningFailedException extends ServiceUnavailableException {
  constructor() {
    super('Session could not be started, try again');
  }
}
