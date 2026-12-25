import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsIn, IsString, MaxLength } from 'class-validator';

import { INVALID_EMAIL_MESSAGE } from '@/core/validation/email.constants';
import { IfPresent } from '@/core/validation/if-present.decorator';
import { NormalizeEmail } from '@/core/validation/normalize-email.decorator';
import { UserStatus } from '@/modules/users/user-status.enum';

import { DisplayName } from '../display-name.decorator';

/** Statuses a PATCH may set; the rest belong to registration and deletion. */
export const EDITABLE_STATUSES = [UserStatus.Active, UserStatus.Blocked] as const;
export type EditableStatus = (typeof EDITABLE_STATUSES)[number];
export const STATUS_MESSAGE = `status must be one of: ${EDITABLE_STATUSES.join(', ')}`;

/** What the handler gets: an alias, so Nest sees `Object` and the global ValidationPipe leaves the body to `updateUserBodyPipe`. */
export type UpdateUserBody = Readonly<UpdateUserDto>;

/** 1-3 fields; `email` and `status` also need `users@update_any`. Keys are checked by `updateUserBodyPipe`. */
export class UpdateUserDto {
  @DisplayName()
  displayName?: string | null;

  @ApiPropertyOptional({
    format: 'email',
    maxLength: 254,
    example: 'user@example.com',
    description: 'Needs users@update_any. Trimmed and lower-cased; user+tag@ is kept.',
  })
  // `email: null` is a 400, not "no change".
  @IfPresent()
  @NormalizeEmail()
  @IsString({ message: INVALID_EMAIL_MESSAGE })
  @IsEmail({}, { message: INVALID_EMAIL_MESSAGE })
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({
    enum: EDITABLE_STATUSES,
    description: 'Needs users@update_any. blocked ends the sessions of the user.',
  })
  @IfPresent()
  @IsIn(EDITABLE_STATUSES, { message: STATUS_MESSAGE })
  status?: EditableStatus;
}
