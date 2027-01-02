import { ApiProperty } from '@nestjs/swagger';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { ErrorResponseDto } from '@/core/http/errors/error-response.dto';

/** OpenAPI only: the 503 body when the letter was not sent but the challenge was kept. */
export class EmailChangeNotSentResponseDto extends ErrorResponseDto {
  @ApiProperty({ enum: [true], example: true })
  confirmationRequired: true;

  @ApiProperty({ enum: ConfirmationMethod, enumName: 'ConfirmationMethod' })
  method: ConfirmationMethod;

  @ApiProperty({ format: 'uuid', description: 'For POST …/email-change/resend' })
  challengeId: string;

  @ApiProperty({ example: 60, description: 'When resend may send a letter' })
  retryAfterSeconds: number;
}
