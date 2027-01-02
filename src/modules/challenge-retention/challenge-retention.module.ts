import { Module } from '@nestjs/common';

import { AuthModule } from '@/modules/auth/auth.module';
import { DeletionChallengeModule } from '@/modules/users/deletion/challenge/deletion-challenge.module';
import { EmailChangeModule } from '@/modules/users/email-change/email-change.module';

import { ChallengeRetentionAudit } from './challenge-retention.audit';
import { ChallengeRetentionSettings } from './challenge-retention.settings';
import { ChallengeRetentionWorker } from './challenge-retention.worker';

/** Its own module: the three attempt tables belong to auth, email change and deletion. */
@Module({
  imports: [AuthModule, EmailChangeModule, DeletionChallengeModule],
  providers: [ChallengeRetentionWorker, ChallengeRetentionSettings, ChallengeRetentionAudit],
})
export class ChallengeRetentionModule {}
