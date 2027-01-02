import { BadRequestException, PipeTransform } from '@nestjs/common';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

/**
 * Body of a confirm route: `token` (magic link) or a code with its id field (OTP): `attemptId`
 * for registration and login, `challengeId` for email change.
 * The global ValidationPipe skips union types (Object at runtime), so the DTO is picked here.
 */
export class ConfirmBodyPipe<Otp extends object, Link extends object> implements PipeTransform<
  unknown,
  Promise<Otp | Link>
> {
  constructor(
    private readonly otpDto: ClassConstructor<Otp>,
    private readonly linkDto: ClassConstructor<Link>,
    private readonly idField = 'attemptId',
  ) {}

  async transform(value: unknown): Promise<Otp | Link> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new BadRequestException(['body must be an object']);
    }

    const hasToken = 'token' in value;
    if (hasToken && ('code' in value || this.idField in value)) {
      throw new BadRequestException([`send either token, or ${this.idField} with code — not both`]);
    }

    const metatype: ClassConstructor<Otp | Link> = hasToken ? this.linkDto : this.otpDto;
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
