import { ApiProperty } from '@nestjs/swagger';

import { ErrorResponseDto } from '@/core/http/errors/error-response.dto';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';

/** OpenAPI only: the 503 body of login when the letter was not sent. */
export class ConfirmationEmailNotSentResponseDto extends ErrorResponseDto {
  @ApiProperty({ enum: [true], example: true })
  confirmationRequired: true;

  @ApiProperty({ enum: ConfirmationMethod, enumName: 'ConfirmationMethod' })
  method: ConfirmationMethod;

  @ApiProperty({ format: 'uuid', description: 'For POST /auth/login/resend' })
  attemptId: string;

  @ApiProperty({ example: 60, description: 'When resend or a new login may send a letter' })
  retryAfterSeconds: number;
}
