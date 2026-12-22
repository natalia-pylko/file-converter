import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export const USER_ID_MESSAGE = 'userId must be 1-128 characters: letters, digits, _ or -';

/** The course format, wider than a UUID: a well-formed id that is not a UUID is simply "no such user". */
export class UserIdParamDto {
  @ApiProperty({ minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_-]{1,128}$' })
  @Matches(/^[A-Za-z0-9_-]{1,128}$/, { message: USER_ID_MESSAGE })
  userId: string;
}
