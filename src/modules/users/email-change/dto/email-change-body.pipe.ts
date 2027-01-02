import { BadRequestException, PipeTransform } from '@nestjs/common';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

/**
 * The global ValidationPipe drops unknown keys silently; here `method` or a typo is a 400 (course:
 * the server picks the method). The route types the body as `unknown`, so the global pipe skips it.
 */
export class EmailChangeBodyPipe<T extends object> implements PipeTransform<unknown, Promise<T>> {
  constructor(
    private readonly dto: ClassConstructor<T>,
    private readonly fields: readonly string[],
  ) {}

  async transform(value: unknown): Promise<T> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new BadRequestException(['body must be an object']);
    }
    const unknown = Object.keys(value).filter((key) => !this.fields.includes(key));
    if (unknown.length > 0) {
      // Key names only, never their values.
      throw new BadRequestException(unknown.map((key) => `property ${key} is not allowed`));
    }
    const dto = plainToInstance(this.dto, value);
    const errors = await validate(dto);
    if (errors.length > 0) {
      throw new BadRequestException(
        errors.flatMap((error) => Object.values(error.constraints ?? {})),
      );
    }
    return dto;
  }
}
