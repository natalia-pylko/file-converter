import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

/** A provider, not env reads: e2e switch the method with overrideProvider (env is frozen on import). */
@Injectable()
export class SelfDeletionSettings {
  /** Method for new challenges; resend and confirm use the method stored in the challenge. */
  readonly method: ConfirmationMethod;
  readonly confirmUrl: string;

  constructor(config: ConfigService) {
    this.method = config.get('DELETION_CONFIRMATION_METHOD') as ConfirmationMethod;
    this.confirmUrl = config.get('DELETION_CONFIRM_URL');
  }
}
