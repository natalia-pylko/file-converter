import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { deleteChallengesSentBefore } from '@/core/email-challenge/delete-challenges-sent-before';
import { WITH_ROW_LOCK } from '@/core/database/row-lock';

import { DeletionConsumedReason } from './deletion-consumed-reason.enum';
import { DeletionChallenge } from './deletion-challenge.entity';

/** The only place that reads and writes `deletion_challenges`. Locks need @Transactional. */
@Injectable()
export class DeletionChallengesRepository {
  constructor(
    @InjectRepository(DeletionChallenge)
    private readonly challenges: Repository<DeletionChallenge>,
  ) {}

  /** By id AND owner: someone else's challenge looks exactly like a missing one. */
  findOwnWithLock(id: string, userId: string): Promise<DeletionChallenge | null> {
    return this.challenges.findOne({ where: { id, userId }, lock: WITH_ROW_LOCK });
  }

  findOpenByUserIdWithLock(userId: string): Promise<DeletionChallenge | null> {
    return this.challenges.findOne({
      where: { userId, consumedAt: IsNull() },
      lock: WITH_ROW_LOCK,
    });
  }

  /** The pause starts before the letter goes out, so a parallel start already sees it. */
  create(
    userId: string,
    method: ConfirmationMethod,
    secretHash: string,
    now: Date,
  ): Promise<DeletionChallenge> {
    return this.challenges.save(
      this.challenges.create({ userId, method, secretHash, lastSentAt: now }),
    );
  }

  async consume(id: string, reason: DeletionConsumedReason, now: Date): Promise<void> {
    await this.challenges.update({ id }, { consumedAt: now, consumedReason: reason });
  }

  /** Every open challenge of the user at once; at most one by the partial unique index. */
  async consumeOpenByUserId(
    userId: string,
    reason: DeletionConsumedReason,
    now: Date,
  ): Promise<number> {
    const result = await this.challenges.update(
      { userId, consumedAt: IsNull() },
      { consumedAt: now, consumedReason: reason },
    );
    return result.affected ?? 0;
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.challenges.delete({ userId });
  }

  /** Retention: one batch of attempts last sent before `before`. */
  deleteSentBefore(before: Date, limit: number): Promise<number> {
    return deleteChallengesSentBefore(this.challenges, before, limit);
  }

  async incrementAttempts(id: string): Promise<void> {
    await this.challenges.increment({ id }, 'attempts', 1);
  }

  /** One UPDATE: the old secret stops working in the same commit that starts the new pause. */
  async replaceSecret(id: string, secretHash: string, now: Date): Promise<void> {
    await this.challenges.update({ id }, { secretHash, lastSentAt: now, attempts: 0 });
  }
}
