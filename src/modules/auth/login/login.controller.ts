import { Body, Controller, HttpCode, HttpStatus, Ip, Post, Res } from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
// `import type`: with emitDecoratorMetadata a type in a decorated signature must not be a value import.
import type { FastifyReply } from 'fastify';

import { ThrottlerName, UseThrottler } from '@/core/throttler/use-throttler.decorator';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { AuthCookies } from '@/modules/auth/tokens/auth-cookies';

import { LoginDto } from './dto/login.dto';
import { ApiLoginDocs } from './login.docs';
import { LoginService } from './login.service';

@ApiTags('auth')
@Controller('auth')
export class LoginController {
  constructor(
    private readonly loginService: LoginService,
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
