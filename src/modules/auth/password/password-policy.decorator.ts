import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_MIN_LENGTH = 8;
/** Upper bound rejects huge inputs before the (deliberately slow) hashing. */
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_LETTER_MESSAGE = 'password must contain at least one letter';
export const PASSWORD_DIGIT_MESSAGE = 'password must contain at least one digit';

/**
 * Password policy from the course: 8+ chars, at least one letter of any alphabet and one digit.
 * Surrounding spaces are kept: the password is never trimmed.
 * Also documents the field in OpenAPI, so the description lives next to the rules.
 */
export const PasswordPolicy = (): PropertyDecorator =>
  applyDecorators(
    ApiProperty({
      description: `${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters, at least one letter (any alphabet) and one digit. Not trimmed.`,
      minLength: PASSWORD_MIN_LENGTH,
      maxLength: PASSWORD_MAX_LENGTH,
      example: 'Secret123',
    }),
    IsString(),
    MinLength(PASSWORD_MIN_LENGTH),
    MaxLength(PASSWORD_MAX_LENGTH),
    Matches(/\p{L}/u, { message: PASSWORD_LETTER_MESSAGE }),
    Matches(/\d/, { message: PASSWORD_DIGIT_MESSAGE }),
  );
