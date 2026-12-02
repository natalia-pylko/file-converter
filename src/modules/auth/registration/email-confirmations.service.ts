import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ConfirmationMethod } from './confirmation-method.enum';
import { EmailConfirmation } from './email-confirmation.entity';

/** A code or link is valid for 10 minutes (course 1.3.2). */
export const CONFIRMATION_TTL_SECONDS = 600;
/** One letter per minute per email (course 1.3.2). */
export const RESEND_COOLDOWN_SECONDS = 60;
/** Wrong code entries per attempt; the 5th may still be right (course 1.3.2). */
export const MAX_ATTEMPTS = 5;

/** SELECT … FOR UPDATE until COMMIT: parallel confirms take turns. Needs @Transactional. */
const WITH_ROW_LOCK = { mode: 'pessimistic_write' } as const;

const expiryFrom = (now: Date): Date => new Date(now.getTime() + CONFIRMATION_TTL_SECONDS * 1000);

/** Seconds until the next letter is allowed; 0 = now. NULL lastSentAt = the last send failed. */
export function secondsUntilResend(lastSentAt: Date | null, now: Date): number {
  if (!lastSentAt) {
    return 0;
  }
  const leftMs = lastSentAt.getTime() + RESEND_COOLDOWN_SECONDS * 1000 - now.getTime();
  return Math.max(0, Math.ceil(leftMs / 1000));
}

/** The only place that reads and writes `email_confirmations`. */
@Injectable()
export class EmailConfirmationsService {
  constructor(
    @InjectRepository(EmailConfirmation)
    private readonly confirmations: Repository<EmailConfirmation>,
  ) {}

  /**
   * `lastSentAt = now` starts the cooldown before the letter goes out, so a parallel resend
   * sees the cooldown. If sending fails, resetCooldown() clears it.
   */
  create(
    userId: string,
    method: ConfirmationMethod,
    secretHash: string,
    now: Date,
  ): Promise<EmailConfirmation> {
    return this.confirmations.save(
      this.confirmations.create({
        userId,
        method,
        secretHash,
        expiresAt: expiryFrom(now),
        lastSentAt: now,
      }),
    );
  }

  /**
   * The letter did not go out: resend is allowed at once instead of after the cooldown.
   * Only our own: a later resend may have started a new cooldown while SMTP hung.
   */
  async resetCooldown(id: string, sentAt: Date): Promise<void> {
    await this.confirmations.update({ id, lastSentAt: sentAt }, { lastSentAt: null });
  }

  findByIdWithLock(id: string): Promise<EmailConfirmation | null> {
    return this.confirmations.findOne({ where: { id }, lock: WITH_ROW_LOCK });
  }

  /** Only magic_link rows: a 6-digit code's hash must never match a token lookup. */
  findByLinkTokenWithLock(secretHash: string): Promise<EmailConfirmation | null> {
    return this.confirmations.findOne({
      where: { secretHash, method: ConfirmationMethod.MagicLink },
      lock: WITH_ROW_LOCK,
    });
  }

  findByUserIdWithLock(userId: string): Promise<EmailConfirmation | null> {
    return this.confirmations.findOne({ where: { userId }, lock: WITH_ROW_LOCK });
  }

  /**
   * Resend: the old secret stops working (its hash is gone), TTL and attempts start over,
   * the cooldown starts like in create(). attemptId stays the same. Returns the updated row.
   */
  async replaceSecret(
    confirmation: EmailConfirmation,
    secretHash: string,
    now: Date,
  ): Promise<EmailConfirmation> {
    const fields = { secretHash, expiresAt: expiryFrom(now), attempts: 0, lastSentAt: now };
    await this.confirmations.update({ id: confirmation.id }, fields);
    return { ...confirmation, ...fields };
  }

  async incrementFailedAttempts(id: string): Promise<void> {
    await this.confirmations.increment({ id }, 'attempts', 1);
  }

  async markUsed(id: string, now: Date): Promise<void> {
    await this.confirmations.update({ id }, { usedAt: now });
  }
}
