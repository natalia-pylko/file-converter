import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { ThrottlerException } from '@nestjs/throttler';
// `import type`: with emitDecoratorMetadata a type in a decorated signature must not be a value import.
import type { FastifyReply } from 'fastify';

import { ErrorResponseDto, errorExample } from '@/core/http/error-response.dto';
import { ThrottlerName, UseThrottler } from '@/core/throttler/use-throttler.decorator';
import { PASSWORD_DIGIT_MESSAGE } from '@/modules/auth/password/password-policy.decorator';
import { EmailTakenException } from '@/modules/users/users.exceptions';

import type { ConfirmBody } from './dto/confirm-body.pipe';
import { ConfirmBodyPipe } from './dto/confirm-body.pipe';
import { ConfirmMagicLinkDto } from './dto/confirm-magic-link.dto';
import { ConfirmOtpDto, INVALID_CODE_MESSAGE } from './dto/confirm-otp.dto';
import { ConfirmationRequiredResponseDto } from './dto/confirmation-required-response.dto';
import { INVALID_EMAIL_MESSAGE, RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { ResendDto } from './dto/resend.dto';
import {
  ConfirmationAttemptsExhaustedException,
  ConfirmationEmailNotSentException,
  InvalidConfirmationException,
  NoPendingConfirmationException,
  ResendCooldownException,
} from './email-confirmation.exceptions';
import { RegistrationService } from './registration.service';

/**
 * Error examples for Swagger, built from the same exception classes and messages the code throws.
 * Validation lists (400) come from ValidationPipe, so only their messages are shared.
 */
const LETTER_NOT_SENT = errorExample(new ConfirmationEmailNotSentException());
const RATE_LIMITED = {
  summary: 'Per-IP rate limit',
  value: errorExample(new ThrottlerException()),
};

@ApiTags('auth')
@ApiExtraModels(ConfirmOtpDto, ConfirmMagicLinkDto)
@Controller('auth/register')
export class RegistrationController {
  constructor(private readonly registrationService: RegistrationService) {}

  /**
   * Public (guest). 201 active user · 202 letter sent · 400 validation · 409 email taken ·
   * 429 rate limit · 503 letter not sent.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseThrottler(ThrottlerName.Register)
  @ApiOperation({
    summary: 'Register a new user (guest)',
    description:
      'Confirmation off: creates an active account (201). Confirmation on: creates a pending ' +
      'account and emails a code or a link (202); the code/token is never in the response. ' +
      'Does not log in: no tokens or cookies.',
  })
  @ApiCreatedResponse({
    type: RegisterResponseDto,
    description: 'Confirmation off: user is active',
  })
  @ApiAcceptedResponse({
    type: ConfirmationRequiredResponseDto,
    description: 'Confirmation on: user is pending, the letter is sent',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid email or password policy',
    example: errorExample(new BadRequestException([INVALID_EMAIL_MESSAGE, PASSWORD_DIGIT_MESSAGE])),
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Email is already registered (pending accounts included)',
    example: errorExample(new EmailTakenException()),
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'Rate limit exceeded',
    example: RATE_LIMITED.value,
    headers: {
      'Retry-After-register': {
        description: 'Seconds until this IP may call register again (rate limit)',
        schema: { type: 'integer' },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description: 'Letter not sent; the pending account stays — use resend, not register',
    example: LETTER_NOT_SENT,
  })
  async register(
    @Body() dto: RegisterDto,
    // passthrough: Nest still serializes the return value; we only change the status code.
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RegisterResponseDto | ConfirmationRequiredResponseDto> {
    const result = await this.registrationService.register(dto);
    if (result instanceof ConfirmationRequiredResponseDto) {
      reply.status(HttpStatus.ACCEPTED);
    }
    return result;
  }

  /** Public (guest): no auth guard. */
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @UseThrottler(ThrottlerName.Confirm)
  @ApiOperation({
    summary: 'Confirm the email of a pending registration',
    description:
      'Send either `attemptId` + `code` (OTP) or `token` (magic link: everything after ' +
      '`#token=` in the link from the letter). Opening the link does not confirm by itself. ' +
      '5 wrong codes lock the attempt (429); a new code comes only through resend.',
  })
  @ApiBody({
    schema: {
      oneOf: [{ $ref: getSchemaPath(ConfirmOtpDto) }, { $ref: getSchemaPath(ConfirmMagicLinkDto) }],
    },
    examples: {
      otp: {
        summary: 'Code (OTP)',
        value: { attemptId: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70', code: '004217' },
      },
      magicLink: {
        summary: 'Magic link token',
        value: { token: 'q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM' },
      },
    },
  })
  @ApiOkResponse({ type: RegisterResponseDto, description: 'Email confirmed, user is active' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Malformed body, or the code/token is wrong, expired, already used or unknown',
    examples: {
      validation: {
        summary: 'Malformed body',
        value: errorExample(new BadRequestException([INVALID_CODE_MESSAGE])),
      },
      invalid: {
        summary: 'Wrong, expired, used or unknown code/token',
        value: errorExample(new InvalidConfirmationException()),
      },
    },
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'Too many wrong codes for this attempt (use resend), or rate limit exceeded',
    examples: {
      attemptsExhausted: {
        summary: '5 wrong codes: request a new one via resend',
        value: errorExample(new ConfirmationAttemptsExhaustedException()),
      },
      rateLimited: RATE_LIMITED,
    },
    headers: {
      'Retry-After-confirm': {
        description:
          'Rate limit only: seconds until this IP may call confirm again. ' +
          'Not sent for exhausted attempts — only resend unlocks them',
        schema: { type: 'integer' },
      },
    },
  })
  confirm(@Body(ConfirmBodyPipe) body: ConfirmBody): Promise<RegisterResponseDto> {
    return this.registrationService.confirm(body);
  }

  /** Public (guest): no auth guard. */
  @Post('resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseThrottler(ThrottlerName.Resend)
  @ApiOperation({
    summary: 'Send a new confirmation code or link',
    description:
      'Same `attemptId`; the previous code/link stops working, the 10-minute TTL and the ' +
      '5 attempts start over. The method is the one of the pending registration, not the ' +
      'current server setting. Once a minute per email.',
  })
  @ApiAcceptedResponse({
    type: ConfirmationRequiredResponseDto,
    description: 'A new letter is sent',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid email, or no pending confirmation for it (unknown or already active)',
    examples: {
      validation: {
        summary: 'Invalid email',
        value: errorExample(new BadRequestException([INVALID_EMAIL_MESSAGE])),
      },
      notPending: {
        summary: 'Unknown or already active email (same answer for both)',
        value: errorExample(new NoPendingConfirmationException()),
      },
    },
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'Less than 60 s since the last letter for this email, or the per-IP rate limit',
    examples: {
      cooldown: {
        summary: 'Once a minute per email (see Retry-After)',
        value: errorExample(new ResendCooldownException()),
      },
      rateLimited: RATE_LIMITED,
    },
    headers: {
      'Retry-After': {
        description: 'Seconds until resend is allowed for this email (60 s cooldown)',
        schema: { type: 'integer' },
      },
      'Retry-After-resend': {
        description: 'Seconds until this IP may call resend again (rate limit)',
        schema: { type: 'integer' },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description: 'Letter not sent; resend can be retried at once',
    example: LETTER_NOT_SENT,
  })
  resend(@Body() dto: ResendDto): Promise<ConfirmationRequiredResponseDto> {
    return this.registrationService.resend(dto);
  }
}
