import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Matches } from 'class-validator';

import {
  INVALID_ATTEMPT_ID_MESSAGE,
  INVALID_CODE_MESSAGE,
} from '@/modules/auth/registration/dto/confirm-otp.dto';

/** Finish login by code: the attempt from the 202 response + the 6 digits from the letter. */
export class LoginConfirmOtpDto {
  @ApiProperty({ format: 'uuid', description: 'attemptId from the 202 response of login' })
  @IsUUID(undefined, { message: INVALID_ATTEMPT_ID_MESSAGE })
  attemptId: string;

  @ApiProperty({ example: '004217', pattern: '^\\d{6}$', description: '6 digits from the letter' })
  @IsString()
  @Matches(/^\d{6}$/, { message: INVALID_CODE_MESSAGE })
  code: string;
}
