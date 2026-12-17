import { Controller, Get, Module } from '@nestjs/common';

/** Names of handlers that ran; must stay empty: a route without a declaration never runs. */
export const misconfiguredCalls: string[] = [];

@Controller('test-misconfigured')
class MisconfiguredTestController {
  @Get('forgotten')
  forgotten(): void {
    misconfiguredCalls.push('forgotten');
  }
}

/** A route with no access declaration: guard answers 503, readiness reports `routes: down`. */
@Module({ controllers: [MisconfiguredTestController] })
export class MisconfiguredTestModule {}
