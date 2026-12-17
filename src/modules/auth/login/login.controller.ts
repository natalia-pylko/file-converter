import { Body, Controller, HttpCode, HttpStatus, Ip, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
// `import type`: with emitDecoratorMetadata a type in a decorated signature must not be a value import.
import type { FastifyReply, FastifyRequest } from 'fastify';

import { Public } from '@/core/access/public.decorator';
import { ApiCsrfProtection } from '@/core/http/csrf/api-csrf-protection.decorator';
import { ThrottlerName, UseThrottler } from '@/core/throttler/use-throttler.decorator';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { ConfirmationRequiredResponseDto } from '@/modules/auth/email-challenge/confirmation-required-response.dto';
import { SessionService } from '@/modules/auth/session/session.service';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import type { LoginConfirmBody } from './confirmation/dto/login-confirm-body';
import { loginConfirmBodyPipe } from './confirmation/dto/login-confirm-body';
import { LoginResendDto } from './confirmation/dto/login-resend.dto';
import { LoginConfirmationService } from './confirmation/login-confirmation.service';
import { LoginDto } from './dto/login.dto';
import {
  ApiLoginConfirmDocs,
  ApiLoginDocs,
  ApiLoginResendDocs,
  ApiLogoutDocs,
  ApiRefreshDocs,
} from './login.docs';
import { LoginService } from './login.service';

@ApiTags('auth')
@ApiCsrfProtection()
@Controller('auth')
export class LoginController {
  constructor(
    private readonly loginService: LoginService,
    private readonly sessions: SessionService,
    private readonly cookies: AuthCookies,
    private readonly audit: AuthAudit,
    private readonly confirmation: LoginConfirmationService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseThrottler(ThrottlerName.Login)
  @ApiLoginDocs()
  async login(
    @Body() dto: LoginDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ConfirmationRequiredResponseDto | void> {
    const result = await this.loginService.login(dto, ip);
    if (result.kind === 'confirmation') {
      reply.status(HttpStatus.ACCEPTED);
      return result.response;
    }
    this.cookies.set(reply, result.pair);
  }

  /** Public (guest): the attempt and the secret from the letter are the credentials. */
  @Public()
  @Post('login/confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseThrottler(ThrottlerName.Confirm)
  @ApiLoginConfirmDocs()
  async confirmLogin(
    @Body(loginConfirmBodyPipe) body: LoginConfirmBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const pair = await this.confirmation.confirm(body);
    this.cookies.set(reply, pair);
  }

  /** Public (guest): a new letter for an open attempt, once a minute. */
  @Public()
  @Post('login/resend')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseThrottler(ThrottlerName.Resend)
  @ApiLoginResendDocs()
  resendLogin(@Body() dto: LoginResendDto): Promise<ConfirmationRequiredResponseDto> {
    return this.confirmation.resend(dto.attemptId);
  }

  /** Authenticated by the refresh cookie itself (no access guard): it is how an expired access is renewed. */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseThrottler(ThrottlerName.Refresh)
  @ApiRefreshDocs()
  async refresh(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    // On 401 or 503 no cookie is touched: the client's refresh cookie stays usable for a retry.
    const pair = await this.sessions.refresh(this.cookies.read(request, 'refresh'));
    this.cookies.set(reply, pair);
  }

  /** Public: needs no valid token, so a broken session can always be cleared. */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiLogoutDocs()
  logout(@Res({ passthrough: true }) reply: FastifyReply): void {
    this.cookies.clear(reply);
    this.audit.logout();
  }
}
