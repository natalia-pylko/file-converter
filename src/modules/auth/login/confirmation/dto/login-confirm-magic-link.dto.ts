import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

export const INVALID_LOGIN_TOKEN_MESSAGE = 'token is malformed';

// A strict UUID before the dot: anything else would reach Postgres as an invalid uuid (500).
const LOGIN_TOKEN_PATTERN =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\.[A-Za-z0-9_-]{43}$';

/** Finish login by link: the `attemptId.secret` token from the letter's link. */
export class LoginConfirmMagicLinkDto {
  @ApiProperty({
    pattern: LOGIN_TOKEN_PATTERN,
    example: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70.q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM',
    description: 'Everything after #token= in the link from the letter',
  })
  @IsString()
  @Matches(new RegExp(LOGIN_TOKEN_PATTERN), { message: INVALID_LOGIN_TOKEN_MESSAGE })
  token: string;
}
