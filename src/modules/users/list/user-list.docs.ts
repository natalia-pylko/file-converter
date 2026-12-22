import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';

import {
  DATABASE_UNAVAILABLE_EXAMPLE,
  ErrorResponseDto,
  errorExample,
  LIMITS_UNAVAILABLE_EXAMPLE,
} from '@/core/http/errors/error-response.dto';
import { ApiTooManyRequests } from '@/core/throttler/api-too-many-requests.decorator';
import { GLOBAL_THROTTLER } from '@/core/throttler/use-throttler.decorator';

import { UserListQueryDto } from './dto/user-list-query.dto';
import { UserListResponseDto } from './dto/user-list-response.dto';
import { LIMIT_MESSAGE } from './user-list.constants';
import { InvalidCursorException } from './user-list.exceptions';

export const ApiListUsersDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'List users (users@list)',
      description:
        'Pages follow `nextCursor`; there is no page number and no total count. A walk shows only users ' +
        'registered before its first page and lasts 15 minutes. Emails are never masked. ' +
        'Order: valid session → `users@list` (403) → query (400) → cursor (400 `invalid_cursor`).',
    }),
    ApiQuery({ type: UserListQueryDto }),
    ApiOkResponse({ type: UserListResponseDto }),
    ApiBadRequestResponse({
      type: ErrorResponseDto,
      description: 'An unknown, repeated or invalid parameter, or a cursor that does not fit',
      examples: {
        query: {
          summary: 'Invalid parameter',
          value: errorExample(new BadRequestException([LIMIT_MESSAGE])),
        },
        cursor: {
          summary: 'Changed or expired cursor, or other parameters than on the first page',
          value: errorExample(new InvalidCursorException('signature')),
        },
      },
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description:
        'Database or rate-limit store unavailable, or the query took longer than 2 seconds',
      examples: { database: DATABASE_UNAVAILABLE_EXAMPLE, limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );
