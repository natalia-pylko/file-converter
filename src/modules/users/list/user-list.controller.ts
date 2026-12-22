import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { UserListResponseDto } from './dto/user-list-response.dto';
import { UserListQueryPipe } from './user-list-query.pipe';
import { ApiListUsersDocs } from './user-list.docs';
import { UserListService } from './user-list.service';
import type { UserListInput } from './user-list.types';

/** Course 3.1.7. The guard runs before the pipe: without `users@list` a bad query is still a 403. */
@ApiTags('users')
@Controller('admin/users')
export class UserListController {
  constructor(private readonly users: UserListService) {}

  @RequirePermission('users', 'list')
  @Get()
  @ApiListUsersDocs()
  list(@Query(UserListQueryPipe) input: UserListInput): Promise<UserListResponseDto> {
    return this.users.list(input);
  }
}
