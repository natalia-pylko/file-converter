import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ConfirmMagicLinkDto } from './confirm-magic-link.dto';
import { ConfirmOtpDto } from './confirm-otp.dto';

export type ConfirmBody = ConfirmOtpDto | ConfirmMagicLinkDto;

/**
 * The global ValidationPipe skips a union type (at runtime it is just Object), so this pipe
 * picks the DTO by its fields and validates it with the same options.
 */
@Injectable()
export class ConfirmBodyPipe implements PipeTransform<unknown, Promise<ConfirmBody>> {
  async transform(value: unknown): Promise<ConfirmBody> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new BadRequestException(['body must be an object']);
    }

    const hasToken = 'token' in value;
    if (hasToken && ('code' in value || 'attemptId' in value)) {
      throw new BadRequestException(['send either token, or attemptId with code — not both']);
    }

    const metatype: ClassConstructor<ConfirmBody> = hasToken ? ConfirmMagicLinkDto : ConfirmOtpDto;
    const dto = plainToInstance(metatype, value);
    const errors = await validate(dto, { whitelist: true });
    if (errors.length > 0) {
      throw new BadRequestException(
        errors.flatMap((error) => Object.values(error.constraints ?? {})),
      );
    }
    return dto;
  }
}
