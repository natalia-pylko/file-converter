import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Matches } from 'class-validator';

import { CHALLENGE_ID_MESSAGE } from './resend-challenge.dto';

export const INVALID_CHALLENGE_CODE_MESSAGE = 'code must be 6 digits';

/** Confirm by code: the challenge from the 202 answer + the 6 digits from the letter. */
export class ConfirmChallengeOtpDto {
  @ApiProperty({ format: 'uuid', description: 'challengeId from the 202 answer' })
  @IsUUID(undefined, { message: CHALLENGE_ID_MESSAGE })
  challengeId: string;

  @ApiProperty({ example: '004217', pattern: '^\\d{6}$', description: '6 digits from the letter' })
  @IsString()
  @Matches(/^\d{6}$/, { message: INVALID_CHALLENGE_CODE_MESSAGE })
  code: string;
}
