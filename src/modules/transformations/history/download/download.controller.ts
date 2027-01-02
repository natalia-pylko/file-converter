import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { ApiOwnDownloadDocs, ApiUserDownloadDocs } from './download.docs';
import { TransformationDownloadService } from './download.service';
import { sendStoredFile } from './send-stored-file';

/** Course 1.6. Ids are checked by the service, after the permission and the limit. */
@ApiTags('transformations')
@Controller()
export class DownloadController {
  constructor(private readonly downloads: TransformationDownloadService) {}

  @RequirePermission('transformations', 'download')
  @Get('api/transformations/history/:itemId/download')
  @ApiOwnDownloadDocs()
  async downloadOwn(
    @CurrentUserId() actorUserId: string,
    @Param('itemId') itemId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile> {
    return sendStoredFile(reply, await this.downloads.downloadOwn(actorUserId, itemId));
  }

  @RequirePermission('transformations', 'download_any')
  @Get('admin/users/:userId/transformations/history/:itemId/download')
  @ApiUserDownloadDocs()
  async downloadOfUser(
    @CurrentUserId() actorUserId: string,
    @Param('userId') userId: string,
    @Param('itemId') itemId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile> {
    return sendStoredFile(reply, await this.downloads.downloadOfUser(actorUserId, userId, itemId));
  }
}
