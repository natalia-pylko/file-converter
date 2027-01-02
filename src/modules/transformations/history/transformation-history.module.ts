import { Module } from '@nestjs/common';

import { UsersModule } from '@/modules/users/users.module';

import { TransformationsModule } from '../transformations.module';
import { DownloadAudit } from './download/download.audit';
import { DownloadController } from './download/download.controller';
import { DownloadLimiter } from './download/download.limiter';
import { DownloadRepository } from './download/download.repository';
import { TransformationDownloadService } from './download/download.service';
import { DownloadSettings } from './download/download.settings';
import { HistoryQueryPipe } from './history-query.pipe';
import { HistoryAudit } from './history.audit';
import { HistoryController } from './history.controller';
import { HistoryLimiter } from './history.limiter';
import { HistoryRepository } from './history.repository';
import { TransformationHistoryService } from './history.service';
import { HistorySettings } from './history.settings';
import { HistoryRetentionRepository } from './retention/history-retention.repository';
import { HistoryRetentionWorker } from './retention/history-retention.worker';

@Module({
  imports: [TransformationsModule, UsersModule],
  controllers: [HistoryController, DownloadController],
  providers: [
    TransformationHistoryService,
    HistoryRepository,
    HistoryLimiter,
    HistoryAudit,
    HistorySettings,
    HistoryQueryPipe,
    HistoryRetentionRepository,
    HistoryRetentionWorker,
    TransformationDownloadService,
    DownloadRepository,
    DownloadLimiter,
    DownloadAudit,
    DownloadSettings,
  ],
})
export class TransformationHistoryModule {}
