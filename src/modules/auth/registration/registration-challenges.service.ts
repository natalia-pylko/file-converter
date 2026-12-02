import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ConfirmationMethod } from './confirmation-method.enum';
import { RegistrationChallenge } from './registration-challenge.entity';

/** A code or link is valid for 10 minutes (course 1.3.2). */
export const CHALLENGE_TTL_SECONDS = 600;
/** One letter per minute per email (course 1.3.2). */
export const RESEND_COOLDOWN_SECONDS = 60;
/** Wrong code entries per attempt; the 5th may still be right (course 1.3.2). */
export const MAX_ATTEMPTS = 5;

/** SELECT … FOR UPDATE until COMMIT: parallel confirms take turns. Needs @Transactional. */
const FOR_UPDATE = { mode: 'pessimistic_write' } as const;

/** The only place that reads and writes `registration_challenges`. */
@Injectable()
export class RegistrationChallengesService {
  constructor(
    @InjectRepository(RegistrationChallenge)
    private readonly challenges: Repository<RegistrationChallenge>,
  ) {}

  /**
   * `lastSentAt = now` books the send slot before the letter goes out, so a parallel resend
   * sees the cooldown. If sending fails, releaseSendSlot() frees it.
   */
  create(
    userId: string,
    method: ConfirmationMethod,
    secretHash: string,
    now: Date,
  ): Promise<RegistrationChallenge> {
    return this.challenges.save(
      this.challenges.create({
        userId,
        method,
        secretHash,
        expiresAt: new Date(now.getTime() + CHALLENGE_TTL_SECONDS * 1000),
        lastSentAt: now,
      }),
    );
  }

  /** The letter did not go out: resend is allowed at once instead of after the cooldown. */
  async releaseSendSlot(id: string): Promise<void> {
    await this.challenges.update({ id }, { lastSentAt: null });
  }

  findByIdForUpdate(id: string): Promise<RegistrationChallenge | null> {
    return this.challenges.findOne({ where: { id }, lock: FOR_UPDATE });
  }

  /** Only magic_link rows: a 6-digit code's hash must never match a token lookup. */
  findByHashForUpdate(secretHash: string): Promise<RegistrationChallenge | null> {
    return this.challenges.findOne({
      where: { secretHash, method: ConfirmationMethod.MagicLink },
      lock: FOR_UPDATE,
    });
  }

  async recordFailure(id: string): Promise<void> {
    await this.challenges.increment({ id }, 'attempts', 1);
  }

  async consume(id: string, now: Date): Promise<void> {
    await this.challenges.update({ id }, { consumedAt: now });
  }
}
