import { Controller, Get, Logger, Post, SetMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { AccessModule } from './access.module';
import { Public } from './public.decorator';
import { ROUTE_PERMISSION } from './route-access.constants';
import { RouteAccessCheck } from './route-access.check';

@Controller('sample')
class SampleController {
  @Public()
  @Get('open')
  open(): void {}

  @SetMetadata(ROUTE_PERMISSION, { permission: 'sample', action: 'read' })
  @Get('closed')
  closed(): void {}

  @Post('forgotten')
  forgotten(): void {}

  @Public()
  @SetMetadata(ROUTE_PERMISSION, { permission: 'sample', action: 'write' })
  @Post('both')
  both(): void {}

  helper(): void {}
}

describe('RouteAccessCheck', () => {
  let check: RouteAccessCheck;
  let error: jest.SpyInstance;

  beforeEach(async () => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const moduleRef = await Test.createTestingModule({
      imports: [AccessModule],
      controllers: [SampleController],
    }).compile();
    await moduleRef.init(); // runs onApplicationBootstrap
    check = moduleRef.get(RouteAccessCheck);
  });

  afterEach(() => jest.restoreAllMocks());

  it('reports only routes without a valid declaration', () => {
    expect(check.problems()).toEqual([
      { operation: 'SampleController.forgotten', problem: 'missing' },
      { operation: 'SampleController.both', problem: 'public_with_other' },
    ]);
  });

  it('logs each problem once at startup', () => {
    expect(error).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith({
      message: 'Route without a valid access declaration: SampleController.forgotten (missing)',
      event: 'route_access_invalid',
      operation: 'SampleController.forgotten',
      problem: 'missing',
    });
  });
});
