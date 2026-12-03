import { ApiProperty } from '@nestjs/swagger';

/** Shape of Nest's default error body (BaseExceptionFilter). Used only to document 4xx/5xx in OpenAPI. */
export class ErrorResponseDto {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: ['email must be an email'],
    description: 'One message, or a list of validation messages for 400',
  })
  message: string | string[];

  @ApiProperty({ example: 'Bad Request', required: false })
  error?: string;
}
