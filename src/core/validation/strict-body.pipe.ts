import { BadRequestException, PipeTransform } from '@nestjs/common';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

export interface StrictBodyOptions {
  /** Set → an empty object is a 400 with this message (PATCH must change something). */
  emptyMessage?: string;
  /** Set → the answer to unknown keys instead of naming them: a query key may hold an email, and 400 messages are logged. */
  unknownMessage?: string;
}

/**
 * The global ValidationPipe drops unknown keys silently, so a typo would answer 200. Routes type the
 * body as an alias or `unknown` (metatype `Object`), the global pipe skips it, and this one rejects them.
 */
export class StrictBodyPipe<T extends object> implements PipeTransform<unknown, Promise<T>> {
  constructor(
    private readonly dto: ClassConstructor<T>,
    private readonly fields: readonly string[],
    private readonly options: StrictBodyOptions = {},
  ) {}

  async transform(value: unknown): Promise<T> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new BadRequestException(['body must be an object']);
    }
    const keys = Object.keys(value);
    if (this.options.emptyMessage !== undefined && keys.length === 0) {
      throw new BadRequestException([this.options.emptyMessage]);
    }
    const unknown = keys.filter((key) => !this.fields.includes(key));
    if (unknown.length > 0) {
      // Key names only, never their values.
      const { unknownMessage } = this.options;
      throw new BadRequestException(
        unknownMessage === undefined
          ? unknown.map((key) => `property ${key} is not allowed`)
          : [unknownMessage],
      );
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
