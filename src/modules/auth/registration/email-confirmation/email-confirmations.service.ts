import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { WITH_ROW_LOCK } from '@/core/database/row-lock';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { CONFIRMATION_TTL_SECONDS } from '@/core/email-challenge/email-challenge.policy';

import { EmailConfirmation } from './email-confirmation.entity';

const expiryFrom = (now: Date): Date => new Date(now.getTime() + CONFIRMATION_TTL_SECONDS * 1000);

/** The only place that reads and writes `email_confirmations`. */
@Injectable()
export class EmailConfirmationsService {
  constructor(
    @InjectRepository(EmailConfirmation)
    private readonly confirmations: Repository<EmailConfirmation>,
  ) {}

  /** Cooldown starts before the letter goes out, so a parallel resend already sees it. */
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

  /** Only our own cooldown: a later resend may have started a new one while SMTP hung. */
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

  /** Resend: the old secret stops working, TTL and attempts start over, attemptId stays. */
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

  async markUsedByUserId(userId: string, now: Date): Promise<void> {
    await this.confirmations.update({ userId, usedAt: IsNull() }, { usedAt: now });
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.confirmations.delete({ userId });
  }
}
