import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';

/** A provider, not env reads: e2e switch settings with overrideProvider (env is frozen on import). */
@Injectable()
export class RegistrationSettings {
  /** Applies only to new registrations; existing pending attempts are confirmed either way. */
  readonly confirmationEnabled: boolean;
  /** Method for new registrations; resend and confirm use the method stored in the attempt. */
  readonly method: ConfirmationMethod;
  /** Frontend page for the magic link. */
  readonly confirmUrl: string;

  constructor(config: ConfigService) {
    this.confirmationEnabled = config.get('REGISTRATION_CONFIRMATION_ENABLED');
    this.method = config.get('REGISTRATION_CONFIRMATION_METHOD') as ConfirmationMethod;
    this.confirmUrl = config.get('REGISTRATION_CONFIRM_URL');
  }
}
