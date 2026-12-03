import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_MIN_LENGTH = 8;
/** Upper bound rejects huge inputs before the (deliberately slow) hashing. */
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Password policy from the course: 8+ chars, at least one letter of any alphabet and one digit.
 * Surrounding spaces are kept: the password is never trimmed.
 */
export const PasswordPolicy = (): PropertyDecorator =>
  applyDecorators(
    IsString(),
    MinLength(PASSWORD_MIN_LENGTH),
    MaxLength(PASSWORD_MAX_LENGTH),
    Matches(/\p{L}/u, { message: 'password must contain at least one letter' }),
    Matches(/\d/, { message: 'password must contain at least one digit' }),
  );
