import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { UserUpdateModule } from '../update/user-update.module';
import { UsersModule } from '../users.module';
import { StorageCleanupJob } from './cleanup/storage-cleanup-job.entity';
import { StorageCleanupJobsRepository } from './cleanup/storage-cleanup-jobs.repository';
import { StorageCleanupAudit } from './cleanup/storage-cleanup.audit';
import { StorageCleanupSettings } from './cleanup/storage-cleanup.settings';
import { StorageCleanupWorker } from './cleanup/storage-cleanup.worker';
import { UserPhotoAudit } from './user-photo.audit';
import { UserPhotoController } from './user-photo.controller';
import { UserPhotoEraser } from './user-photo.eraser';
import { UserPhotoService } from './user-photo.service';

/** On top of `UsersModule` and `UserUpdateModule` (access and change budget), like the other user routes. */
@Module({
  imports: [UsersModule, UserUpdateModule, TypeOrmModule.forFeature([StorageCleanupJob])],
  controllers: [UserPhotoController],
  providers: [
    UserPhotoService,
    UserPhotoAudit,
    UserPhotoEraser,
    StorageCleanupJobsRepository,
    StorageCleanupWorker,
    StorageCleanupSettings,
    StorageCleanupAudit,
  ],
})
export class UserPhotoModule {}
