import { ApiProperty } from '@nestjs/swagger';

import { ConfirmationMethod } from './confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS, RESEND_COOLDOWN_SECONDS } from './email-challenge.policy';

/** 202 body: the letter is on its way. The code or token itself is never here — only in the letter. */
export class ConfirmationRequiredResponseDto {
  @ApiProperty({ enum: [true], example: true })
  confirmationRequired: true;

  @ApiProperty({ enum: ConfirmationMethod, enumName: 'ConfirmationMethod' })
  method: ConfirmationMethod;

  @ApiProperty({
    format: 'uuid',
    description: 'The attempt: send it back together with the code to the confirm route',
  })
  attemptId: string;

  @ApiProperty({ example: CONFIRMATION_TTL_SECONDS })
  expiresInSeconds: number;

  @ApiProperty({ example: RESEND_COOLDOWN_SECONDS })
  resendAfterSeconds: number;

  static of(attempt: { id: string; method: ConfirmationMethod }): ConfirmationRequiredResponseDto {
    const dto = new ConfirmationRequiredResponseDto();
    dto.confirmationRequired = true;
    dto.method = attempt.method;
    dto.attemptId = attempt.id;
    dto.expiresInSeconds = CONFIRMATION_TTL_SECONDS;
    dto.resendAfterSeconds = RESEND_COOLDOWN_SECONDS;
    return dto;
  }
}
