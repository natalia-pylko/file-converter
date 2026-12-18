import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength } from 'class-validator';

import { INVALID_EMAIL_MESSAGE } from '@/core/validation/email.constants';
import { NormalizeEmail } from '@/core/validation/normalize-email.decorator';

export const START_EMAIL_CHANGE_FIELDS = ['newEmail'] as const;

/** Only the address: the server picks the method (EMAIL_CHANGE_METHOD), the client never sends it. */
export class StartEmailChangeDto {
  @ApiProperty({
    format: 'email',
    maxLength: 254,
    example: 'new@example.com',
    description: 'Trimmed and lower-cased like at registration; user+tag@ is kept',
  })
  @NormalizeEmail()
  @IsString({ message: INVALID_EMAIL_MESSAGE })
  @IsEmail({}, { message: INVALID_EMAIL_MESSAGE })
  @MaxLength(254)
  newEmail: string;
}
