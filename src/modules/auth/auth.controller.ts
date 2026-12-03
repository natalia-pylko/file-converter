import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';

import { ThrottlerName, UseThrottler } from '@/core/throttler/use-throttler.decorator';

import { RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { RegistrationService } from './registration.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly registrationService: RegistrationService) {}

  /** Public (guest). 201 active user · 400 validation · 409 email taken · 429 rate limit. */
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @UseThrottler(ThrottlerName.Register)
  register(@Body() dto: RegisterDto): Promise<RegisterResponseDto> {
    return this.registrationService.register(dto);
  }
}
