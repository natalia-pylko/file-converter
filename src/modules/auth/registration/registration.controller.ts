import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import { ApiExtraModels, ApiTags } from '@nestjs/swagger';
// `import type`: with emitDecoratorMetadata a type in a decorated signature must not be a value import.
import type { FastifyReply } from 'fastify';

import { Public } from '@/core/access/public.decorator';
import { ApiCsrfProtection } from '@/core/http/csrf/api-csrf-protection.decorator';
import { ThrottlerName, UseThrottler } from '@/core/throttler/use-throttler.decorator';
import { ConfirmationRequiredResponseDto } from '@/modules/auth/email-challenge/confirmation-required-response.dto';

import type { ConfirmBody } from './dto/confirm-body';
import { confirmBodyPipe } from './dto/confirm-body';
import { ConfirmMagicLinkDto } from './dto/confirm-magic-link.dto';
import { ConfirmOtpDto } from './dto/confirm-otp.dto';
import { RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { ResendDto } from './dto/resend.dto';
import { ApiConfirmDocs, ApiRegisterDocs, ApiResendDocs } from './registration.docs';
import { RegistrationService } from './registration.service';

@ApiTags('auth')
@ApiCsrfProtection()
@ApiExtraModels(ConfirmOtpDto, ConfirmMagicLinkDto)
@Controller('auth/register')
export class RegistrationController {
  constructor(private readonly registrationService: RegistrationService) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseThrottler(ThrottlerName.Register)
  @ApiRegisterDocs()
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

  @Public()
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @UseThrottler(ThrottlerName.Confirm)
  @ApiConfirmDocs()
  confirm(@Body(confirmBodyPipe) body: ConfirmBody): Promise<RegisterResponseDto> {
    return this.registrationService.confirm(body);
  }

  @Public()
  @Post('resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseThrottler(ThrottlerName.Resend)
  @ApiResendDocs()
  resend(@Body() dto: ResendDto): Promise<ConfirmationRequiredResponseDto> {
    return this.registrationService.resend(dto);
  }
}
