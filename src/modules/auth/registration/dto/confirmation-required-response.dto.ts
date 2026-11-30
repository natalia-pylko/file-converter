import { ApiProperty } from '@nestjs/swagger';

import { ConfirmationMethod } from '@/modules/auth/registration/confirmation-method.enum';
import { RegistrationChallenge } from '@/modules/auth/registration/registration-challenge.entity';
import {
  CHALLENGE_TTL_SECONDS,
  RESEND_COOLDOWN_SECONDS,
} from '@/modules/auth/registration/registration-challenges.service';

/** 202 body: the letter is on its way. The code or token itself is never here — only in the letter. */
export class ConfirmationRequiredResponseDto {
  @ApiProperty({ enum: [true], example: true })
  confirmationRequired: true;

  @ApiProperty({ enum: ConfirmationMethod, enumName: 'ConfirmationMethod' })
  method: ConfirmationMethod;

  @ApiProperty({
    format: 'uuid',
    description: 'Send it back together with the code to POST /auth/register/confirm',
  })
  attemptId: string;

  @ApiProperty({ example: CHALLENGE_TTL_SECONDS })
  expiresInSeconds: number;

  @ApiProperty({ example: RESEND_COOLDOWN_SECONDS })
  resendAfterSeconds: number;

  static fromChallenge(challenge: RegistrationChallenge): ConfirmationRequiredResponseDto {
    const dto = new ConfirmationRequiredResponseDto();
    dto.confirmationRequired = true;
    dto.method = challenge.method;
    dto.attemptId = challenge.id;
    dto.expiresInSeconds = CHALLENGE_TTL_SECONDS;
    dto.resendAfterSeconds = RESEND_COOLDOWN_SECONDS;
    return dto;
  }
}
