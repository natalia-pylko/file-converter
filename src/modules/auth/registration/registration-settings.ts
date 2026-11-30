import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

import { ConfirmationMethod } from './confirmation-method.enum';

/**
 * Registration scenario settings — the only place that reads them from config.
 * A provider (not direct env reads) so e2e tests can switch otp / magic_link with overrideProvider:
 * env is frozen once ConfigModule is imported.
 */
@Injectable()
export class RegistrationSettings {
  /** Applies only to new registrations; existing pending attempts are confirmed either way. */
  readonly confirmationEnabled: boolean;
  /** Method for new registrations; resend and confirm use the method stored in the attempt. */
  readonly method: ConfirmationMethod;
  /** Frontend page for the magic link. */
  readonly confirmUrl: string;

  constructor(config: ConfigService) {
    this.confirmationEnabled = String(config.get('REGISTRATION_CONFIRMATION_ENABLED')) === 'true';
    this.method = config.get('REGISTRATION_CONFIRMATION_METHOD') as ConfirmationMethod;
    this.confirmUrl = config.get('REGISTRATION_CONFIRM_URL');
  }
}
