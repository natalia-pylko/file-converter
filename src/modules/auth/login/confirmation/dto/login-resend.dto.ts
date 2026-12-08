import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

import { INVALID_ATTEMPT_ID_MESSAGE } from '@/modules/auth/registration/dto/confirm-otp.dto';

/** Resend for login: the attempt from the 202 response (the method stays the attempt's own). */
export class LoginResendDto {
  @ApiProperty({ format: 'uuid', description: 'attemptId from the 202 response of login' })
  @IsUUID(undefined, { message: INVALID_ATTEMPT_ID_MESSAGE })
  attemptId: string;
}
