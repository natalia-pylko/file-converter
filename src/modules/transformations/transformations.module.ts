import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { UsersModule } from '@/modules/users/users.module';

import { Transformation } from './transformation.entity';
import { TransformationsEraser } from './transformations.eraser';
import { TransformationsRepository } from './transformations.repository';

/** The part shared by every kind of conversion: it knows no concrete format. */
@Module({
  imports: [TypeOrmModule.forFeature([Transformation]), UsersModule],
  providers: [TransformationsRepository, TransformationsEraser],
  exports: [TransformationsRepository],
})
export class TransformationsModule {}
