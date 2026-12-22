import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { DeletionChallenge } from './deletion-challenge.entity';
import { DeletionChallengeRevoker } from './deletion-challenge.revoker';
import { DeletionChallengesRepository } from './deletion-challenges.repository';

/** Separate from UserDeletionModule, which imports the email change: that flow closes these challenges too. */
@Module({
  imports: [TypeOrmModule.forFeature([DeletionChallenge])],
  providers: [DeletionChallengesRepository, DeletionChallengeRevoker],
  exports: [DeletionChallengesRepository, DeletionChallengeRevoker],
})
export class DeletionChallengeModule {}
