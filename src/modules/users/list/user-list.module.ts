import { Module } from '@nestjs/common';

import { UsersModule } from '../users.module';
import { UserListCursorCodec } from './cursor/user-list-cursor.codec';
import { UserListAudit } from './user-list.audit';
import { UserListController } from './user-list.controller';
import { UserListLimiter } from './user-list.limiter';
import { UserListRepository } from './user-list.repository';
import { UserListService } from './user-list.service';
import { UserListSettings } from './user-list.settings';

@Module({
  imports: [UsersModule],
  controllers: [UserListController],
  providers: [
    UserListService,
    UserListRepository,
    UserListCursorCodec,
    UserListLimiter,
    UserListAudit,
    UserListSettings,
  ],
})
export class UserListModule {}
