import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches } from 'class-validator';

/** Confirm by link: the token from the letter's link. */
export class ConfirmMagicLinkDto {
  @ApiProperty({
    pattern: '^[A-Za-z0-9_-]{43}$',
    example: 'q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM',
    description: 'Everything after #token= in the link from the letter',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'token is malformed' })
  token: string;
}
