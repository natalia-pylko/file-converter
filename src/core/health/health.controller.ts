import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { HealthCheck } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';

import { HealthService } from './health.service';
import { Public } from '@/core/access/public.decorator';
import { ConfigService } from '@/core/config/config.service';

// Orchestrator probes come often from one IP: a 429 would mark a healthy app as down.
@SkipThrottle()
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly healthService: HealthService,
    private readonly configService: ConfigService,
  ) {}

  // Liveness: the process answers; no dependency, so a DB or Redis outage does not restart it.
  @Public()
  @Get('live')
  @ApiOkResponse({ description: 'The process is alive', example: { status: 'ok' } })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  // Readiness is closed at the deploy level: the proxy does not forward /health/ready.
  @Public()
  @Get('ready')
  @HealthCheck()
  async ready() {
    // The flag turns off only DB/Redis pings; a route without a declaration is never "ready".
    return this.healthService.checkHealth({
      dependencies: this.configService.get('HEALTH_CHECK_ENABLED'),
    });
  }
}
