import { HttpException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';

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
}

/**
 * The body Nest sends for `exception`, for the `example(s)` option of `@Api…Response`.
 * Built like BaseExceptionFilter does it, so a documented example cannot drift from the real
 * response: an object response is sent as is (`{ message, error, statusCode }`), a string one
 * becomes `{ statusCode, message }` without `error`.
 */
export function errorExample(exception: HttpException): ErrorResponseDto {
  const response = exception.getResponse();
  return typeof response === 'object'
    ? (response as ErrorResponseDto)
    : { statusCode: exception.getStatus(), message: response };
}
