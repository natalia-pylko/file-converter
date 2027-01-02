import { ApiProperty } from '@nestjs/swagger';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import {
  CONFIRMATION_TTL_SECONDS,
  RESEND_COOLDOWN_SECONDS,
} from '@/core/email-challenge/email-challenge.policy';

/** 202: the letter went to the new address. No code, token or email here (course 1.3.2). */
export class EmailChangeAcceptedDto {
  @ApiProperty({ enum: [true], example: true })
  confirmationRequired: true;

  @ApiProperty({ enum: ConfirmationMethod, enumName: 'ConfirmationMethod' })
  method: ConfirmationMethod;

  @ApiProperty({ format: 'uuid', description: 'For resend and for confirm by code' })
  challengeId: string;

  @ApiProperty({ example: CONFIRMATION_TTL_SECONDS })
  expiresInSeconds: number;

  @ApiProperty({ example: RESEND_COOLDOWN_SECONDS })
  resendAfterSeconds: number;

  static of(challenge: { id: string; method: ConfirmationMethod }): EmailChangeAcceptedDto {
    const dto = new EmailChangeAcceptedDto();
    dto.confirmationRequired = true;
    dto.method = challenge.method;
    dto.challengeId = challenge.id;
    dto.expiresInSeconds = CONFIRMATION_TTL_SECONDS;
    dto.resendAfterSeconds = RESEND_COOLDOWN_SECONDS;
    return dto;
  }
}
