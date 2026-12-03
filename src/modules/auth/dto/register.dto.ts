import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

import { NormalizeEmail } from './normalize-email.decorator';
import { PasswordPolicy } from './password-policy.decorator';

export class RegisterDto {
  @ApiProperty({
    format: 'email',
    maxLength: 254,
    example: 'user@example.com',
    description: 'Trimmed and lower-cased by the server. user+tag@ is a separate address.',
  })
  @NormalizeEmail()
  @IsEmail()
  @MaxLength(254)
  email: string;

  @PasswordPolicy()
  password: string;
}
