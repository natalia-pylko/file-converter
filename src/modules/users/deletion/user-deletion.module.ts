import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '@/modules/auth/auth.module';
import { RbacModule } from '@/modules/rbac/rbac.module';

import { EmailChangeModule } from '../email-change/email-change.module';
import { UsersModule } from '../users.module';
import { DeletionAudit } from './deletion.audit';
import { DeletionJob } from './job/deletion-job.entity';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';
import { UserDeletionService } from './user-deletion.service';

/** Deletion touches data of every module: roles (RBAC), attempts (auth, email change). */
@Module({
  imports: [
    TypeOrmModule.forFeature([DeletionJob]),
    UsersModule,
    RbacModule,
    AuthModule,
    EmailChangeModule,
  ],
  providers: [UserDeletionService, DeletionJobsRepository, DeletionAudit],
})
export class UserDeletionModule {}
