import { HttpException } from '@nestjs/common';
import { ApiProperty, ApiResponseExamples } from '@nestjs/swagger';

import { DatabaseUnavailableException } from '@/core/database/database-unavailable.exception';
import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';

/** Shape of Nest's default error body (BaseExceptionFilter). Used only to document 4xx/5xx in OpenAPI. */
export class ErrorResponseDto {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: ['email must be a valid email address'],
    description: 'One message, or a list of validation messages for 400',
  })
  message: string | string[];

  @ApiProperty({
    example: 'Bad Request',
    required: false,
    description: 'Absent when the exception was created from a plain string (e.g. every 429)',
  })
  error?: string;

  @ApiProperty({
    example: 'invalid_session',
    required: false,
    description:
      'Stable machine-readable code where the contract defines one; the message may change',
  })
  code?: string;
}

/** Nest's body plus `code`: the client branches on the code, not on the message text. */
export function codedErrorBody(
  statusCode: number,
  error: string,
  message: string,
  code: string,
): Required<ErrorResponseDto> {
  return { statusCode, error, message, code };
}

/** Built like BaseExceptionFilter does it, so an OpenAPI example cannot drift from the real body. */
export function errorExample(exception: HttpException): ErrorResponseDto {
  const response = exception.getResponse();
  return typeof response === 'object'
    ? (response as ErrorResponseDto)
    : { statusCode: exception.getStatus(), message: response };
}

/** Any route that touches the DB can answer 503 (HttpExceptionFilter maps a lost connection). */
export const DATABASE_UNAVAILABLE_EXAMPLE: ApiResponseExamples = {
  summary: 'Database unavailable',
  value: errorExample(new DatabaseUnavailableException()),
};

/** Every rate-limited route answers 503 while Redis is down (fail closed). */
export const LIMITS_UNAVAILABLE_EXAMPLE: ApiResponseExamples = {
  summary: 'Rate-limit store unavailable',
  value: errorExample(new RedisUnavailableException()),
};
