import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MailModule } from '@/core/mail/mail.module';
import { AuthModule } from '@/modules/auth/auth.module';
import { AuthorizationModule } from '@/modules/authorization/authorization.module';

import { DeletionChallengeModule } from '../deletion/challenge/deletion-challenge.module';
import { UsersModule } from '../users.module';
import { EmailChangeChallenge } from './challenge/email-change-challenge.entity';
import { EmailChangeChallengeRevoker } from './challenge/email-change-challenge.revoker';
import { EmailChangeChallengesRepository } from './challenge/email-change-challenges.repository';
import { EmailChangeSecretService } from './email-change-secret.service';
import { EmailChangeSettings } from './email-change-settings';
import { EmailChangeAudit } from './email-change.audit';
import { EmailChangeController } from './email-change.controller';
import { EmailChangeService } from './email-change.service';

/** On top of `UsersModule`; exports the revoker so PATCH can close an open change in its transaction. */
@Module({
  imports: [
    TypeOrmModule.forFeature([EmailChangeChallenge]),
    UsersModule,
    AuthorizationModule,
    // LoginChallengeRevoker: a confirmed change ends a login code sent to the old address.
    AuthModule,
    MailModule,
    // A confirmed change also closes a deletion code sent to the old address.
    DeletionChallengeModule,
  ],
  controllers: [EmailChangeController],
  providers: [
    EmailChangeService,
    EmailChangeChallengesRepository,
    EmailChangeChallengeRevoker,
    EmailChangeSecretService,
    EmailChangeSettings,
    EmailChangeAudit,
  ],
  exports: [EmailChangeChallengeRevoker],
})
export class EmailChangeModule {}
