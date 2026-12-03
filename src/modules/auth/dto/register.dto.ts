import { IsEmail, MaxLength } from 'class-validator';

import { NormalizeEmail } from './normalize-email.decorator';
import { PasswordPolicy } from './password-policy.decorator';

export class RegisterDto {
  @NormalizeEmail()
  @IsEmail()
  @MaxLength(254)
  email: string;

  @PasswordPolicy()
  password: string;
}
