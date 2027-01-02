import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

import { EmailChangeConsumedReason } from './email-change-consumed-reason.enum';
import { consumedRejection, rejectionOf } from './email-change-challenge.policy';

const now = new Date('2026-12-18T12:00:00Z');
const minutesAgo = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);

describe('consumedRejection', () => {
  it('an open challenge: null', () => {
    expect(consumedRejection({ consumedAt: null, consumedReason: null })).toBeNull();
  });

  it.each([
    [EmailChangeConsumedReason.Confirmed, { kind: 'invalid', reason: 'consumed' }],
    [EmailChangeConsumedReason.Replaced, { kind: 'invalid', reason: 'consumed' }],
    [EmailChangeConsumedReason.UserInactive, { kind: 'invalid', reason: 'consumed' }],
    [
      EmailChangeConsumedReason.AttemptsExhausted,
      { kind: 'exhausted', reason: 'attempts_exhausted' },
    ],
    [EmailChangeConsumedReason.AdminOverride, { kind: 'conflict', reason: 'admin_override' }],
    [EmailChangeConsumedReason.EmailConflict, { kind: 'conflict', reason: 'email_conflict' }],
  ])('%s → %o', (consumedReason, expected) => {
    expect(consumedRejection({ consumedAt: now, consumedReason })).toEqual(expected);
  });
});

describe('rejectionOf', () => {
  const open = {
    consumedAt: null,
    consumedReason: null,
    method: ConfirmationMethod.Otp,
    lastSentAt: minutesAgo(1),
  };

  it('an open challenge of the same method within 10 minutes: go on', () => {
    expect(rejectionOf(open, ConfirmationMethod.Otp, now)).toBeNull();
  });

  it('another method: invalid', () => {
    expect(rejectionOf(open, ConfirmationMethod.MagicLink, now)).toEqual({
      kind: 'invalid',
      reason: 'method_mismatch',
    });
  });

  it('10 minutes after the last letter: expired', () => {
    expect(
      rejectionOf({ ...open, lastSentAt: minutesAgo(10) }, ConfirmationMethod.Otp, now),
    ).toEqual({ kind: 'invalid', reason: 'expired' });
  });

  it('a closed challenge keeps its answer even when also expired or of another method', () => {
    const closed = {
      ...open,
      lastSentAt: minutesAgo(30),
      consumedAt: minutesAgo(5),
      consumedReason: EmailChangeConsumedReason.AttemptsExhausted,
    };

    expect(rejectionOf(closed, ConfirmationMethod.MagicLink, now)).toEqual({
      kind: 'exhausted',
      reason: 'attempts_exhausted',
    });
  });
});
