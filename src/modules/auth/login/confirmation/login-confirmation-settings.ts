import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';

/** A provider, not env reads: e2e switch settings with overrideProvider (env is frozen on import). */
@Injectable()
export class LoginConfirmationSettings {
  /** Applies to new logins only; an open attempt can still be confirmed or resent. */
  readonly enabled: boolean;
  /** Method for new attempts; confirm and resend use the method stored in the attempt. */
  readonly method: ConfirmationMethod;
  readonly confirmUrl: string;

  constructor(config: ConfigService) {
    this.enabled = config.get('LOGIN_EMAIL_CONFIRMATION_ENABLED');
    this.method = config.get('LOGIN_EMAIL_CONFIRMATION_METHOD') as ConfirmationMethod;
    this.confirmUrl = config.get('LOGIN_CONFIRM_URL');
  }
}
