import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, Matches, ValidateIf } from 'class-validator';

import { UserStatus } from '../../user-status.enum';
import {
  CURSOR_MESSAGE,
  LIMIT_MESSAGE,
  ORDER_MESSAGE,
  Q_MESSAGE,
  SEARCH_BY_MESSAGE,
  SORT_MESSAGE,
  STATUS_FILTER_MESSAGE,
  USER_LIST_DEFAULT_LIMIT,
  USER_LIST_MAX_LIMIT,
  USER_LIST_ORDERS,
  USER_LIST_SEARCH_FIELDS,
  USER_LIST_SORTS,
} from '../user-list.constants';
import type { UserListOrder, UserListSearchField, UserListSort } from '../user-list.types';

/** Present means checked: `?status=` is a 400, not "no filter". */
const IfPresent = () => ValidateIf((_object, value) => value !== undefined);

/** Raw query strings; a repeated parameter arrives as an array and fails every check below. */
export class UserListQueryDto {
  @ApiPropertyOptional({
    description:
      '`nextCursor` of the previous page; absent on the first one. Opaque, valid for 15 minutes from the first page. Send it with the same other parameters.',
  })
  @IfPresent()
  @IsString({ message: CURSOR_MESSAGE })
  @IsNotEmpty({ message: CURSOR_MESSAGE })
  cursor?: string;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: USER_LIST_MAX_LIMIT,
    default: USER_LIST_DEFAULT_LIMIT,
  })
  @IfPresent()
  @Matches(/^(?:[1-9]\d?|100)$/, { message: LIMIT_MESSAGE })
  limit?: string;

  @ApiPropertyOptional({
    enum: USER_LIST_SEARCH_FIELDS,
    description: 'Only together with `q`: `id` is an exact match, the others match the beginning.',
  })
  @IfPresent()
  @IsIn(USER_LIST_SEARCH_FIELDS, { message: SEARCH_BY_MESSAGE })
  searchBy?: UserListSearchField;

  @ApiPropertyOptional({
    example: 'ana',
    description:
      'Only together with `searchBy`. id: 1-128 of `A-Z a-z 0-9 _ -`; email: 3-254 visible ASCII characters; displayName: 3-80 characters, case-insensitive. `%` and `_` are ordinary characters.',
  })
  @IfPresent()
  @IsString({ message: Q_MESSAGE })
  q?: string;

  @ApiPropertyOptional({ enum: UserStatus, enumName: 'UserStatus' })
  @IfPresent()
  @IsIn(Object.values(UserStatus), { message: STATUS_FILTER_MESSAGE })
  status?: UserStatus;

  @ApiPropertyOptional({ enum: USER_LIST_SORTS, default: 'createdAt' })
  @IfPresent()
  @IsIn(USER_LIST_SORTS, { message: SORT_MESSAGE })
  sort?: UserListSort;

  @ApiPropertyOptional({ enum: USER_LIST_ORDERS, default: 'desc' })
  @IfPresent()
  @IsIn(USER_LIST_ORDERS, { message: ORDER_MESSAGE })
  order?: UserListOrder;
}
