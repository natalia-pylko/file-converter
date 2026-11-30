import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
// `import type`: with emitDecoratorMetadata a type in a decorated signature must not be a value import.
import type { FastifyReply } from 'fastify';

import { ErrorResponseDto } from '@/core/http/error-response.dto';
import { ThrottlerName, UseThrottler } from '@/core/throttler/use-throttler.decorator';

import { ConfirmationRequiredResponseDto } from './dto/confirmation-required-response.dto';
import { RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { RegistrationService } from './registration.service';

@ApiTags('auth')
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
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Email is already registered (pending accounts included)',
  })
  @ApiTooManyRequestsResponse({ type: ErrorResponseDto, description: 'Rate limit exceeded' })
  @ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description: 'Letter not sent; the pending account stays — use resend, not register',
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
}
