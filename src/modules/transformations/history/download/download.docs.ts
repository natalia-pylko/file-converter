import { applyDecorators } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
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
import { UserNotFoundException } from '@/modules/users/users.exceptions';

import {
  DownloadRateLimitedException,
  FileNotReadyException,
  StoredFileNotFoundException,
  StoredFileUnavailableException,
} from './download.exceptions';

const FILE_NOT_FOUND = {
  summary: 'No such item of this user, not saved, failed or expired (one body for all)',
  value: errorExample(new StoredFileNotFoundException()),
};

const common = (notFound: Record<string, { summary: string; value: ErrorResponseDto }> = {}) =>
  applyDecorators(
    ApiOkResponse({
      description:
        'The stored result as a stream; `Content-Type` is the one of its target format (CSV, JSON, XML, YAML, PNG or JPEG)',
      content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
      headers: {
        'Content-Disposition': {
          description: '`attachment; filename="converted.<ext>"`',
          schema: { type: 'string' },
        },
        'X-Content-Type-Options': { description: '`nosniff`', schema: { type: 'string' } },
        'Cache-Control': { description: '`no-store`', schema: { type: 'string' } },
      },
    }),
    ApiNotFoundResponse({
      type: ErrorResponseDto,
      description: 'No file to download',
      examples: { file: FILE_NOT_FOUND, ...notFound },
    }),
    ApiConflictResponse({
      type: ErrorResponseDto,
      description: 'The result is not written to the storage yet, repeat later',
      examples: {
        notReady: { summary: 'Not ready', value: errorExample(new FileNotReadyException()) },
      },
    }),
    ApiTooManyRequests(GLOBAL_THROTTLER, {
      description:
        'Per-IP limit, or more than 60 downloads a minute for one user (own and others’ together)',
      examples: {
        downloadLimit: {
          summary: 'Per-user limit',
          value: errorExample(new DownloadRateLimitedException(30)),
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
      description: 'Database, rate-limit store or result storage unavailable',
      examples: {
        database: DATABASE_UNAVAILABLE_EXAMPLE,
        limits: LIMITS_UNAVAILABLE_EXAMPLE,
        storedFile: {
          summary: 'The stored file cannot be read',
          value: errorExample(new StoredFileUnavailableException()),
        },
      },
    }),
  );

export const ApiOwnDownloadDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Download an own stored result (transformations@download)',
      description:
        'Order: per-IP limit (429) → valid session → `transformations@download` (403) → ' +
        'per-user limit (429) → item (404, 409) → storage (503).',
    }),
    common(),
  );

export const ApiUserDownloadDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Download a stored result of a user (transformations@download_any)',
      description:
        'Order: per-IP limit (429) → valid session → `transformations@download_any` (403, even ' +
        'for a user that does not exist) → per-user limit (429) → user (404) → item (404, 409) → ' +
        'storage (503).',
    }),
    common({
      userNotFound: { summary: 'No such user', value: errorExample(new UserNotFoundException()) },
    }),
  );
