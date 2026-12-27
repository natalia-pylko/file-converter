import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { S3Module } from '@/core/storage/s3/s3.module';
import { UsersModule } from '@/modules/users/users.module';

import { ConverterRegistry } from './converter.registry';
import { ResultSaveRepository } from './storage/result-save.repository';
import { ResultStaging } from './storage/result-staging';
import { ResultStorage } from './storage/result-storage';
import { ResultStorageAudit } from './storage/result-storage.audit';
import { resultStorageProvider } from './storage/result-storage.provider';
import { ResultStorageSettings } from './storage/result-storage.settings';
import { ResultStorageWorker } from './storage/result-storage.worker';
import { TempFiles } from './temp/temp-files';
import { Transformation } from './transformation.entity';
import { TransformationRunner } from './transformation.runner';
import { TransformationsAudit } from './transformations.audit';
import { TransformationsMetrics } from './transformations.metrics';
import { TransformationsEraser } from './transformations.eraser';
import { TransformationsRepository } from './transformations.repository';
import { TransformationsSettings } from './transformations.settings';
import { UserConversionLimiter } from './user-conversion.limiter';

/** The part shared by every kind of conversion: it knows no concrete format. */
@Module({
  imports: [TypeOrmModule.forFeature([Transformation]), UsersModule, S3Module],
  providers: [
    TransformationsRepository,
    TransformationsEraser,
    TransformationsSettings,
    ConverterRegistry,
    TempFiles,
    TransformationsAudit,
    TransformationsMetrics,
    TransformationRunner,
    UserConversionLimiter,
    ResultStorageSettings,
    resultStorageProvider,
    ResultStaging,
    ResultSaveRepository,
    ResultStorageAudit,
    ResultStorageWorker,
  ],
  exports: [
    TransformationsSettings,
    ConverterRegistry,
    TransformationRunner,
    ResultStorage,
    ResultStaging,
    ResultStorageSettings,
    ResultStorageAudit,
  ],
})
export class TransformationsModule {}
