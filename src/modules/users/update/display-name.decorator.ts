import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, ValidateBy, ValidateIf } from 'class-validator';

import {
  DISPLAY_NAME_MAX_CODE_POINTS,
  isValidDisplayName,
  normalizeDisplayName,
} from '../common/normalize-display-name';

export const DISPLAY_NAME_MESSAGE = `displayName must be 1-${DISPLAY_NAME_MAX_CODE_POINTS} characters after trimming, without control characters; send null to clear it`;

/** Optional, nullable name: null clears it, a string is normalized and then checked. */
export const DisplayName = (): PropertyDecorator =>
  applyDecorators(
    ApiPropertyOptional({
      type: String,
      nullable: true,
      maxLength: DISPLAY_NAME_MAX_CODE_POINTS,
      example: 'Ada Lovelace',
      description: `Trimmed and NFC-normalized by the server; 1-${DISPLAY_NAME_MAX_CODE_POINTS} characters. null clears the name.`,
    }),
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? normalizeDisplayName(value) : value,
    ),
    // Absent (undefined) and null skip the checks; the pipe has already decided the key may be here.
    ValidateIf((_object, value) => value !== undefined && value !== null),
    IsString({ message: DISPLAY_NAME_MESSAGE }),
    ValidateBy({
      name: 'isDisplayName',
      validator: {
        validate: (value: unknown) => typeof value === 'string' && isValidDisplayName(value),
        defaultMessage: () => DISPLAY_NAME_MESSAGE,
      },
    }),
  );
