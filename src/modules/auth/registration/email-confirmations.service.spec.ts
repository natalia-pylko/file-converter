import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { ConfirmationMethod } from './confirmation-method.enum';
import { EmailConfirmation } from './email-confirmation.entity';
import { EmailConfirmationsService, secondsUntilResend } from './email-confirmations.service';

describe('EmailConfirmationsService', () => {
  let service: EmailConfirmationsService;

  const repository = {
    create: jest.fn((data: Partial<EmailConfirmation>) => ({ ...data })),
    save: jest.fn((entity: Partial<EmailConfirmation>) =>
      Promise.resolve({ ...entity, id: 'attempt-1' }),
    ),
    update: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      providers: [
        EmailConfirmationsService,
        { provide: getRepositoryToken(EmailConfirmation), useValue: repository },
      ],
    }).compile();

    service = moduleRef.get(EmailConfirmationsService);
  });

  it('creates an attempt valid for 10 minutes with the cooldown started', async () => {
    const now = new Date('2026-11-30T12:00:00Z');

    const confirmation = await service.create('user-1', ConfirmationMethod.Otp, 'hmac', now);

    expect(repository.create).toHaveBeenCalledWith({
      userId: 'user-1',
      method: ConfirmationMethod.Otp,
      secretHash: 'hmac',
      expiresAt: new Date('2026-11-30T12:10:00Z'),
      lastSentAt: now,
    });
    expect(confirmation.id).toBe('attempt-1');
  });

  it('resets only its own cooldown (WHERE lastSentAt = sentAt)', async () => {
    const sentAt = new Date('2026-11-30T12:00:00Z');

    await service.resetCooldown('attempt-1', sentAt);

    expect(repository.update).toHaveBeenCalledWith(
      { id: 'attempt-1', lastSentAt: sentAt },
      { lastSentAt: null },
    );
  });

  it('replaceSecret: new hash, TTL and attempts start over, cooldown started; returns the updated row', async () => {
    const now = new Date('2026-11-30T12:00:00Z');
    const old = {
      id: 'attempt-1',
      method: ConfirmationMethod.Otp,
      secretHash: 'old-hmac',
      attempts: 5,
      expiresAt: new Date('2026-11-30T11:55:00Z'),
      lastSentAt: new Date('2026-11-30T11:50:00Z'),
    } as EmailConfirmation;
    const fresh = {
      secretHash: 'new-hmac',
      expiresAt: new Date('2026-11-30T12:10:00Z'),
      attempts: 0,
      lastSentAt: now,
    };

    const updated = await service.replaceSecret(old, 'new-hmac', now);

    expect(repository.update).toHaveBeenCalledWith({ id: 'attempt-1' }, fresh);
    expect(updated).toEqual({ ...old, ...fresh });
  });
});

describe('secondsUntilResend', () => {
  const sentAt = new Date('2026-11-30T12:00:00Z');
  const after = (ms: number): Date => new Date(sentAt.getTime() + ms);

  it.each([
    ['the last send failed (NULL)', null, sentAt, 0],
    ['right after the letter', sentAt, after(0), 60],
    ['59.1 s later: rounds up, never says 0 too early', sentAt, after(59_100), 1],
    ['exactly 60 s later', sentAt, after(60_000), 0],
    ['long after', sentAt, after(3_600_000), 0],
  ])('%s', (_case, lastSentAt, now, expected) => {
    expect(secondsUntilResend(lastSentAt, now)).toBe(expected);
  });
});
