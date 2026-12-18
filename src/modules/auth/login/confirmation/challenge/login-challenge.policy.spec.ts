import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';
import { consumedRejection, rejectionOf } from './login-challenge.policy';

describe('consumedRejection', () => {
  it.each([
    ['open', null, null],
    [
      'exhausted: 429',
      LoginChallengeConsumedReason.AttemptsExhausted,
      { kind: 'exhausted', reason: 'attempts_exhausted' },
    ],
    [
      'confirmed: 400',
      LoginChallengeConsumedReason.Confirmed,
      { kind: 'invalid', reason: 'consumed' },
    ],
    [
      'user_inactive: 400',
      LoginChallengeConsumedReason.UserInactive,
      { kind: 'invalid', reason: 'consumed' },
    ],
    [
      'email_changed: 400',
      LoginChallengeConsumedReason.EmailChanged,
      { kind: 'invalid', reason: 'consumed' },
    ],
  ])('%s', (_case, consumedReason, expected) => {
    const consumedAt = consumedReason ? new Date() : null;

    expect(consumedRejection({ consumedAt, consumedReason })).toEqual(expected);
  });
});

describe('rejectionOf', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const minutesAgo = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);
  const open = {
    consumedAt: null,
    consumedReason: null,
    method: ConfirmationMethod.Otp,
    lastSentAt: minutesAgo(1),
  };
  const consumed = (reason: LoginChallengeConsumedReason) => ({
    ...open,
    consumedAt: minutesAgo(0),
    consumedReason: reason,
  });

  it('an open attempt of the same method within 10 minutes: go on', () => {
    expect(rejectionOf(open, ConfirmationMethod.Otp, now)).toBeNull();
  });

  it.each([
    [
      'exhausted: 429',
      consumed(LoginChallengeConsumedReason.AttemptsExhausted),
      'exhausted',
      'attempts_exhausted',
    ],
    ['confirmed: 400', consumed(LoginChallengeConsumedReason.Confirmed), 'invalid', 'consumed'],
    ['replaced: 400', consumed(LoginChallengeConsumedReason.Replaced), 'invalid', 'consumed'],
    [
      'the other method: 400',
      { ...open, method: ConfirmationMethod.MagicLink },
      'invalid',
      'method_mismatch',
    ],
    ['expired: 400', { ...open, lastSentAt: minutesAgo(10) }, 'invalid', 'expired'],
  ])('%s', (_case, attempt, kind, reason) => {
    expect(rejectionOf(attempt, ConfirmationMethod.Otp, now)).toEqual({ kind, reason });
  });

  it('exhausted wins over everything else: 429 even if also expired and of the other method', () => {
    const attempt = {
      ...consumed(LoginChallengeConsumedReason.AttemptsExhausted),
      method: ConfirmationMethod.MagicLink,
      lastSentAt: minutesAgo(60),
    };

    expect(rejectionOf(attempt, ConfirmationMethod.Otp, now)?.kind).toBe('exhausted');
  });

  it('a used attempt is "consumed", not "expired", even after 10 minutes', () => {
    const attempt = {
      ...consumed(LoginChallengeConsumedReason.Confirmed),
      lastSentAt: minutesAgo(60),
    };

    expect(rejectionOf(attempt, ConfirmationMethod.Otp, now)?.reason).toBe('consumed');
  });
});
