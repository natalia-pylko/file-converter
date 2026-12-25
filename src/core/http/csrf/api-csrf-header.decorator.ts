import { ApiHeader } from '@nestjs/swagger';

/** Header only, no 403: the guard documents its own 403 examples. */
export const ApiCsrfHeader = (): MethodDecorator & ClassDecorator =>
  ApiHeader({
    name: 'X-CSRF-Protection',
    required: false,
    description: 'Must be `1` when the request comes from another trusted origin',
    schema: { type: 'string', enum: ['1'] },
  });
