import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

import { INVALID_EMAIL_MESSAGE } from '@/core/validation/email.constants';
import { NormalizeEmail } from '@/core/validation/normalize-email.decorator';
import { PasswordPolicy } from '@/modules/auth/password/password-policy.decorator';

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
