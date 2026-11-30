import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ConfirmationMethod } from './confirmation-method.enum';
import { RegistrationChallenge } from './registration-challenge.entity';

/** A code or link is valid for 10 minutes (course 1.3.2). */
export const CHALLENGE_TTL_SECONDS = 600;
/** One letter per minute per email (course 1.3.2). */
export const RESEND_COOLDOWN_SECONDS = 60;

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
}
