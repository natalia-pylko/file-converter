import { BadRequestException, PipeTransform } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { UpdateUserDto } from './update-user.dto';

/** Explicit list, not DTO metadata: `id`, `password`, `photoUrl`, roles are always a 400. */
export const UPDATE_USER_FIELDS = ['displayName', 'email', 'status'] as const;
export const UPDATE_USER_EMPTY_MESSAGE = `body must contain 1-${UPDATE_USER_FIELDS.length} of: ${UPDATE_USER_FIELDS.join(', ')}`;

/**
 * The global ValidationPipe drops unknown keys silently (a typo would answer 200). The route types
 * the body as the alias `UpdateUserBody` (metatype `Object`), so the global pipe skips it and this one rejects them.
 */
export class UpdateUserBodyPipe implements PipeTransform<unknown, Promise<UpdateUserDto>> {
  async transform(value: unknown): Promise<UpdateUserDto> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new BadRequestException(['body must be an object']);
    }
    const keys = Object.keys(value);
    if (keys.length === 0 || keys.length > UPDATE_USER_FIELDS.length) {
      throw new BadRequestException([UPDATE_USER_EMPTY_MESSAGE]);
    }
    const unknown = keys.filter((key) => !(UPDATE_USER_FIELDS as readonly string[]).includes(key));
    if (unknown.length > 0) {
      // Key names only, never their values.
      throw new BadRequestException(unknown.map((key) => `property ${key} is not allowed`));
    }

    const dto = plainToInstance(UpdateUserDto, value);
    const errors = await validate(dto);
    if (errors.length > 0) {
      throw new BadRequestException(
        errors.flatMap((error) => Object.values(error.constraints ?? {})),
      );
    }
    return dto;
  }
}
