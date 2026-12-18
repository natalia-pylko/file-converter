import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

import { LINK_TOKEN_PATTERN } from '@/core/email-challenge/link-token';

export const INVALID_LOGIN_TOKEN_MESSAGE = 'token is malformed';

/** Finish login by link: the `attemptId.secret` token from the letter's link. */
export class LoginConfirmMagicLinkDto {
  @ApiProperty({
    pattern: LINK_TOKEN_PATTERN,
    example: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70.q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM',
    description: 'Everything after #token= in the link from the letter',
  })
  @IsString()
  @Matches(new RegExp(LINK_TOKEN_PATTERN), { message: INVALID_LOGIN_TOKEN_MESSAGE })
  token: string;
}
