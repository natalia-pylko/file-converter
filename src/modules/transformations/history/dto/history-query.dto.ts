import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, Matches, ValidateIf } from 'class-validator';

import { TransformationStatus } from '../../transformation-status.enum';
import { TransformationType } from '../../transformation-type.enum';
import {
  CURSOR_MESSAGE,
  DATE_MESSAGE,
  HISTORY_DEFAULT_LIMIT,
  HISTORY_MAX_LIMIT,
  LIMIT_MESSAGE,
  SOURCE_FORMAT_MESSAGE,
  STATUS_MESSAGE,
  TARGET_FORMAT_MESSAGE,
  TYPE_MESSAGE,
} from '../history.constants';

const FORMAT = /^[a-z]{2,10}$/;
// Year 0000 is refused: Postgres has no such year.
const ISO_UTC = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/** Present means checked: `?status=` is a 400, not "no filter". */
const IfPresent = () => ValidateIf((_object, value) => value !== undefined);

/** Raw query strings; a repeated parameter arrives as an array and fails every check below. */
export class HistoryQueryDto {
  @ApiPropertyOptional({
    description:
      '`nextCursor` of the previous page; absent on the first one. Opaque. Send it with the same other parameters.',
  })
  @IfPresent()
  @IsString({ message: CURSOR_MESSAGE })
  @IsNotEmpty({ message: CURSOR_MESSAGE })
  cursor?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: HISTORY_MAX_LIMIT,
    default: HISTORY_DEFAULT_LIMIT,
  })
  @IfPresent()
  @Matches(/^(?:[1-9]\d?|100)$/, { message: LIMIT_MESSAGE })
  limit?: string;

  @ApiPropertyOptional({ enum: TransformationType, enumName: 'TransformationType' })
  @IfPresent()
  @IsIn(Object.values(TransformationType), { message: TYPE_MESSAGE })
  type?: TransformationType;

  @ApiPropertyOptional({ example: 'csv', description: 'A supported source format.' })
  @IfPresent()
  @Matches(FORMAT, { message: SOURCE_FORMAT_MESSAGE })
  sourceFormat?: string;

  @ApiPropertyOptional({ example: 'json', description: 'A supported target format.' })
  @IfPresent()
  @Matches(FORMAT, { message: TARGET_FORMAT_MESSAGE })
  targetFormat?: string;

  @ApiPropertyOptional({ enum: TransformationStatus, enumName: 'TransformationStatus' })
  @IfPresent()
  @IsIn(Object.values(TransformationStatus), { message: STATUS_MESSAGE })
  status?: TransformationStatus;

  @ApiPropertyOptional({ format: 'date-time', description: 'UTC, inclusive.' })
  @IfPresent()
  @Matches(ISO_UTC, { message: DATE_MESSAGE })
  createdAtFrom?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'UTC, exclusive.' })
  @IfPresent()
  @Matches(ISO_UTC, { message: DATE_MESSAGE })
  createdAtTo?: string;
}
