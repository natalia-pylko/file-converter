import { Module } from '@nestjs/common';

import { UsersModule } from '@/modules/users/users.module';

import { TransformationsModule } from '../transformations.module';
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
  controllers: [HistoryController],
  providers: [
    TransformationHistoryService,
    HistoryRepository,
    HistoryLimiter,
    HistoryAudit,
    HistorySettings,
    HistoryQueryPipe,
    HistoryRetentionRepository,
    HistoryRetentionWorker,
  ],
})
export class TransformationHistoryModule {}
