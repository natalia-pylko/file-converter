import { Body, Controller, HttpCode, HttpStatus, Ip, Post, Req, Res } from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
// `import type`: with emitDecoratorMetadata a type in a decorated signature must not be a value import.
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ApiCsrfProtection } from '@/core/http/api-csrf-protection.decorator';
import { ThrottlerName, UseThrottler } from '@/core/throttler/use-throttler.decorator';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { SessionService } from '@/modules/auth/session/session.service';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { LoginDto } from './dto/login.dto';
import { ApiLoginDocs, ApiRefreshDocs } from './login.docs';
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
  ) {}

  /** Public (guest): no auth guard. */
  @Post('login')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseThrottler(ThrottlerName.Login)
  @ApiLoginDocs()
  async login(
    @Body() dto: LoginDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const pair = await this.loginService.login(dto, ip);
    this.cookies.set(reply, pair);
  }

  /** Authenticated by the refresh cookie itself (no access guard): it is how an expired access is renewed. */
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
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Log out: clear both auth cookies',
    description:
      'Always 204, with or without cookies. Stateless: a copy of the refresh token on ' +
      'another device keeps working until it expires.',
  })
  @ApiNoContentResponse({ description: 'Both cookies are cleared' })
  logout(@Res({ passthrough: true }) reply: FastifyReply): void {
    this.cookies.clear(reply);
    this.audit.logout();
  }
}
