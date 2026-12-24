import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { UserIdParamDto } from '@/core/validation/user-id-param.dto';
import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { HistoryResponseDto } from './dto/history-response.dto';
import { HistoryQueryPipe } from './history-query.pipe';
import { ApiOwnHistoryDocs, ApiUserHistoryDocs } from './history.docs';
import { TransformationHistoryService } from './history.service';
import type { HistoryInput } from './history.types';

/** Course 5.2.3. The guard runs before the pipes: without the right a bad query is still a 403. */
@ApiTags('transformations')
@Controller()
export class HistoryController {
  constructor(private readonly history: TransformationHistoryService) {}

  @RequirePermission('transformations', 'history')
  @Get('api/transformations/history')
  @ApiOwnHistoryDocs()
  listOwn(
    @CurrentUserId() actorUserId: string,
    @Query(HistoryQueryPipe) input: HistoryInput,
  ): Promise<HistoryResponseDto> {
    return this.history.listOwn(actorUserId, input);
  }

  @RequirePermission('transformations', 'history_any')
  @Get('admin/users/:userId/transformations/history')
  @ApiUserHistoryDocs()
  listOfUser(
    @CurrentUserId() actorUserId: string,
    @Param() { userId }: UserIdParamDto,
    @Query(HistoryQueryPipe) input: HistoryInput,
  ): Promise<HistoryResponseDto> {
    return this.history.listOfUser(actorUserId, userId, input);
  }
}
