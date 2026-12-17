import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Matches } from 'class-validator';

export const INVALID_CODE_MESSAGE = 'code must be 6 digits';
export const INVALID_ATTEMPT_ID_MESSAGE = 'attemptId must be a UUID';

/** Confirm by code: the attempt from the 202 response + the 6 digits from the letter. */
export class ConfirmOtpDto {
  @ApiProperty({ format: 'uuid', description: 'attemptId from the 202 response of register' })
  @IsUUID(undefined, { message: INVALID_ATTEMPT_ID_MESSAGE })
  attemptId: string;

  @ApiProperty({ example: '004217', pattern: '^\\d{6}$', description: '6 digits from the letter' })
  @IsString()
  @Matches(/^\d{6}$/, { message: INVALID_CODE_MESSAGE })
  code: string;
}
