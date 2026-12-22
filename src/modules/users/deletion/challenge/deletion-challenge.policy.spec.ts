import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

import { consumedRejection, rejectionOf } from './deletion-challenge.policy';
import { DeletionConsumedReason } from './deletion-consumed-reason.enum';

const now = new Date('2026-12-22T12:00:00Z');
const minutesAgo = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);
const consumed = { kind: 'invalid', reason: 'consumed' };

describe('consumedRejection', () => {
  it('an open challenge: null', () => {
    expect(consumedRejection({ consumedReason: null })).toBeNull();
  });

  it.each([
    [DeletionConsumedReason.Confirmed, consumed],
    [DeletionConsumedReason.Replaced, consumed],
    [DeletionConsumedReason.UserInactive, consumed],
    [DeletionConsumedReason.EmailChanged, consumed],
    [DeletionConsumedReason.AttemptsExhausted, { kind: 'exhausted', reason: 'attempts_exhausted' }],
    [DeletionConsumedReason.JobExists, { kind: 'job_exists', reason: 'job_exists' }],
  ])('%s → %o', (consumedReason, expected) => {
    expect(consumedRejection({ consumedReason })).toEqual(expected);
  });
});

describe('rejectionOf', () => {
  const open = {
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
      consumedReason: DeletionConsumedReason.AttemptsExhausted,
    };

    expect(rejectionOf(closed, ConfirmationMethod.MagicLink, now)).toEqual({
      kind: 'exhausted',
      reason: 'attempts_exhausted',
    });
  });
});
