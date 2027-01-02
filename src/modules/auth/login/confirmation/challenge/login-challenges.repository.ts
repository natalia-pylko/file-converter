import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { WITH_ROW_LOCK } from '@/core/database/row-lock';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { deleteChallengesSentBefore } from '@/core/email-challenge/delete-challenges-sent-before';

import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';
import { LoginChallenge } from './login-challenge.entity';

/** The only place that reads and writes `login_challenges`. */
@Injectable()
export class LoginChallengesRepository {
  constructor(
    @InjectRepository(LoginChallenge) private readonly challenges: Repository<LoginChallenge>,
  ) {}

  /** No lock: only to know which user to lock first (user, then attempt). */
  async findUserId(id: string): Promise<string | null> {
    const row = await this.challenges.findOne({ where: { id }, select: { userId: true } });
    return row?.userId ?? null;
  }

  findByIdWithLock(id: string): Promise<LoginChallenge | null> {
    return this.challenges.findOne({ where: { id }, lock: WITH_ROW_LOCK });
  }

  /** Cheap pre-check; the decision is repeated under the lock. */
  findOpenByUserId(userId: string): Promise<LoginChallenge | null> {
    return this.challenges.findOneBy({ userId, consumedAt: IsNull() });
  }

  findOpenByUserIdWithLock(userId: string): Promise<LoginChallenge | null> {
    return this.challenges.findOne({
      where: { userId, consumedAt: IsNull() },
      lock: WITH_ROW_LOCK,
    });
  }

  /** The pause starts before the letter goes out, so a parallel login already sees it. */
  create(
    userId: string,
    method: ConfirmationMethod,
    secretHash: string,
    now: Date,
  ): Promise<LoginChallenge> {
    return this.challenges.save(
      this.challenges.create({ userId, method, secretHash, lastSentAt: now }),
    );
  }

  async consume(id: string, reason: LoginChallengeConsumedReason, now: Date): Promise<void> {
    await this.challenges.update({ id }, { consumedAt: now, consumedReason: reason });
  }

  /** Every open attempt of the user at once; at most one by the partial unique index. */
  async consumeOpenByUserId(
    userId: string,
    reason: LoginChallengeConsumedReason,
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

  async replaceSecret(id: string, secretHash: string, now: Date): Promise<void> {
    await this.challenges.update({ id }, { secretHash, lastSentAt: now, attempts: 0 });
  }
}
