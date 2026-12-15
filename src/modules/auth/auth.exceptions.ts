import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';
import { RetryAfterException } from '@/core/http/errors/retry-after.exception';
import { LOGIN_FAILURE_WINDOW_SECONDS } from '@/modules/auth/login/failed-login-limiter';

// Shared by login, refresh and the access guard; names without the scenario.

/** 401 for unknown email, wrong password or a user that is not active: one answer for all. */
export class InvalidCredentialsException extends UnauthorizedException {
  constructor() {
    super(codedErrorBody(401, 'Unauthorized', 'Invalid email or password', 'invalid_credentials'));
  }
}

/** 429: 5 failed logins for this email from this IP; the seconds go to `Retry-After`. */
export class TooManyLoginFailuresException extends RetryAfterException {
  constructor(retryAfterSeconds: number = LOGIN_FAILURE_WINDOW_SECONDS) {
    super(
      codedErrorBody(
        429,
        'Too Many Requests',
        'Too many failed login attempts, try again later',
        'too_many_login_failures',
      ),
      retryAfterSeconds,
    );
  }
}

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
