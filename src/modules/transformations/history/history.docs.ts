import { applyDecorators, BadRequestException } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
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
import { USER_ID_MESSAGE } from '@/core/validation/user-id-param.dto';
import { UserNotFoundException } from '@/modules/users/users.exceptions';

import { HistoryQueryDto } from './dto/history-query.dto';
import { HistoryResponseDto } from './dto/history-response.dto';
import { LIMIT_MESSAGE } from './history.constants';
import { HistoryRateLimitedException, InvalidHistoryCursorException } from './history.exceptions';

const PAGES =
  'Newest first; pages follow `nextCursor`, there is no page number and no total count. ' +
  'Send the cursor with the same other parameters.';

const common = () =>
  applyDecorators(
    ApiQuery({ type: HistoryQueryDto }),
    ApiOkResponse({ type: HistoryResponseDto }),
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description:
        'Per-IP limit, or more than 60 history pages a minute for one user (own and others’ together)',
      examples: {
        historyLimit: {
          summary: 'Per-user limit',
          value: errorExample(new HistoryRateLimitedException(30)),
        },
      },
      headers: {
        'Retry-After': {
          description: 'Seconds until the next request is allowed (per-IP or per-user limit)',
          schema: { type: 'integer' },
        },
      },
    }),
    ApiServiceUnavailableResponse({
      type: ErrorResponseDto,
      description: 'Database or rate-limit store unavailable',
      examples: { database: DATABASE_UNAVAILABLE_EXAMPLE, limits: LIMITS_UNAVAILABLE_EXAMPLE },
    }),
  );

const badRequest = (extra: Record<string, { summary: string; value: ErrorResponseDto }> = {}) =>
  ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'An unknown, repeated or invalid parameter, or a cursor that does not fit',
    examples: {
      query: {
        summary: 'Invalid parameter',
        value: errorExample(new BadRequestException([LIMIT_MESSAGE])),
      },
      cursor: {
        summary: 'Damaged cursor, or other parameters than on the previous page',
        value: errorExample(new InvalidHistoryCursorException('query_mismatch')),
      },
      ...extra,
    },
  });

export const ApiOwnHistoryDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Own conversion history (transformations@history)',
      description:
        `${PAGES} Order: per-IP limit (429) → valid session → \`transformations@history\` (403) → ` +
        'query (400) → per-user limit (429) → cursor (400 `invalid_cursor`).',
    }),
    badRequest(),
    common(),
  );

export const ApiUserHistoryDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Conversion history of a user (transformations@history_any)',
      description:
        `${PAGES} Order: per-IP limit (429) → valid session → \`transformations@history_any\` (403, ` +
        'even for a user that does not exist) → userId and query (400) → per-user limit (429) → ' +
        'user (404) → cursor (400 `invalid_cursor`).',
    }),
    badRequest({
      malformedId: {
        summary: 'Malformed userId',
        value: errorExample(new BadRequestException([USER_ID_MESSAGE])),
      },
    }),
    ApiNotFoundResponse({
      type: ErrorResponseDto,
      description: 'No such user',
      examples: {
        userNotFound: { summary: 'Not found', value: errorExample(new UserNotFoundException()) },
      },
    }),
    common(),
  );
