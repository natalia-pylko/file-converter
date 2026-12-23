import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { UsersModule } from '@/modules/users/users.module';

import { ConverterRegistry } from './converter.registry';
import { TempFiles } from './temp/temp-files';
import { Transformation } from './transformation.entity';
import { TransformationRunner } from './transformation.runner';
import { TransformationsAudit } from './transformations.audit';
import { TransformationsEraser } from './transformations.eraser';
import { TransformationsRepository } from './transformations.repository';
import { TransformationsSettings } from './transformations.settings';
import { UserConversionLimiter } from './user-conversion.limiter';

/** The part shared by every kind of conversion: it knows no concrete format. */
@Module({
  imports: [TypeOrmModule.forFeature([Transformation]), UsersModule],
  providers: [
    TransformationsRepository,
    TransformationsEraser,
    TransformationsSettings,
    ConverterRegistry,
    TempFiles,
    TransformationsAudit,
    TransformationRunner,
    UserConversionLimiter,
  ],
  exports: [TransformationsSettings, ConverterRegistry, TransformationRunner],
})
export class TransformationsModule {}
