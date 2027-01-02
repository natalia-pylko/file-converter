import { Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { UserDataErasers } from '@/core/erasure/user-data-erasers';
import { MailModule } from '@/core/mail/mail.module';
import { AuthModule } from '@/modules/auth/auth.module';
import { AuthorizationModule } from '@/modules/authorization/authorization.module';
import { RbacModule } from '@/modules/rbac/rbac.module';

import { UserPermissionCheck } from '../common/user-permission.check';
import { EmailChangeModule } from '../email-change/email-change.module';
import { UsersModule } from '../users.module';
import { DeletionChallengeModule } from './challenge/deletion-challenge.module';
import { DeletionAcceptance } from './deletion-acceptance';
import { DeletionAudit } from './deletion.audit';
import { DeletionJob } from './job/deletion-job.entity';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';
import { DeletionSecretService } from './self/deletion-secret.service';
import { SelfDeletionChallengeService } from './self/self-deletion-challenge.service';
import { SelfDeletionSettings } from './self/self-deletion-settings';
import { SelfDeletionAudit } from './self/self-deletion.audit';
import { SelfDeletionController } from './self/self-deletion.controller';
import { SelfDeletionService } from './self/self-deletion.service';
import { UserAnonymizer } from './user-anonymizer';
import { UserDeletionAccess } from './user-deletion.access';
import { UserDeletionController } from './user-deletion.controller';
import { UserDeletionService } from './user-deletion.service';
import { DeletionWorkerSettings } from './worker/deletion-worker.settings';
import { DeletionWorker } from './worker/deletion.worker';

/** Deletion touches data of every module: roles (RBAC), attempts (auth, email change). */
@Module({
  imports: [
    TypeOrmModule.forFeature([DeletionJob]),
    UsersModule,
    AuthorizationModule,
    RbacModule,
    AuthModule,
    EmailChangeModule,
    DeletionChallengeModule,
    MailModule,
  ],
  controllers: [UserDeletionController, SelfDeletionController],
  providers: [
    UserDeletionService,
    DeletionAcceptance,
    SelfDeletionChallengeService,
    SelfDeletionService,
    SelfDeletionSettings,
    DeletionSecretService,
    SelfDeletionAudit,
    UserAnonymizer,
    UserDeletionAccess,
    UserPermissionCheck,
    DeletionJobsRepository,
    DeletionAudit,
    DeletionWorkerSettings,
    DeletionWorker,
  ],
})
export class UserDeletionModule implements OnModuleInit {
  constructor(private readonly erasers: UserDataErasers) {}

  // What UserAnonymizer cleans in its transaction needs no eraser.
  onModuleInit(): void {
    this.erasers.markCovered([
      'user_roles',
      'email_confirmations',
      'login_challenges',
      'email_change_challenges',
      'deletion_challenges',
      'deletion_jobs',
    ]);
  }
}
