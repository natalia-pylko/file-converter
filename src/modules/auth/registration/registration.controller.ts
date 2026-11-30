import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';

import { ErrorResponseDto } from '@/core/http/error-response.dto';
import { ThrottlerName, UseThrottler } from '@/core/throttler/use-throttler.decorator';

import { RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { RegistrationService } from './registration.service';

@ApiTags('auth')
@Controller('auth/register')
export class RegistrationController {
  constructor(private readonly registrationService: RegistrationService) {}

  /** Public (guest). 201 active user · 400 validation · 409 email taken · 429 rate limit. */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseThrottler(ThrottlerName.Register)
  @ApiOperation({
    summary: 'Register a new user (guest)',
    description: 'Creates an active account. Does not log in: no tokens or cookies.',
  })
  @ApiCreatedResponse({ type: RegisterResponseDto, description: 'User created, status active' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid email or password policy',
  })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'Email is already registered' })
  @ApiTooManyRequestsResponse({ type: ErrorResponseDto, description: 'Rate limit exceeded' })
  register(@Body() dto: RegisterDto): Promise<RegisterResponseDto> {
    return this.registrationService.register(dto);
  }
}
