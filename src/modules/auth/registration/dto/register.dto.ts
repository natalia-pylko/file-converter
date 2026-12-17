import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

import { NormalizeEmail } from '@/modules/auth/common/normalize-email.decorator';
import { PasswordPolicy } from '@/modules/auth/password/password-policy.decorator';

/** Instead of class-validator's default "email must be an email". */
export const INVALID_EMAIL_MESSAGE = 'email must be a valid email address';

export class RegisterDto {
  @ApiProperty({
    format: 'email',
    maxLength: 254,
    example: 'user@example.com',
    description: 'Trimmed and lower-cased by the server. user+tag@ is a separate address.',
  })
  @NormalizeEmail()
  @IsEmail({}, { message: INVALID_EMAIL_MESSAGE })
  @MaxLength(254)
  email: string;

  @PasswordPolicy()
  password: string;
}
