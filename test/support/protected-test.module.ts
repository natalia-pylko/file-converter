import { Controller, Get, Module } from '@nestjs/common';

import { AuthModule } from '@/modules/auth/auth.module';
import { AccessAuth } from '@/modules/auth/session/access-auth.decorator';
import { CurrentUserId } from '@/modules/auth/session/current-user-id.decorator';

/** Test only: the API has no protected route yet. */
@Controller('test')
class ProtectedTestController {
  @Get('protected')
  @AccessAuth()
  whoAmI(@CurrentUserId() userId: string): { userId: string } {
    return { userId };
  }
}

@Module({ imports: [AuthModule], controllers: [ProtectedTestController] })
export class ProtectedTestModule {}

export const PROTECTED_URL = '/test/protected';
