import { isConfirmationExpired, secondsUntilResend } from './email-challenge.policy';

describe('isConfirmationExpired', () => {
  const sentAt = new Date('2026-11-30T12:00:00Z');
  const after = (ms: number): Date => new Date(sentAt.getTime() + ms);

  it.each([
    ['right after the letter', after(0), false],
    ['a second before 10 minutes', after(599_000), false],
    ['exactly 10 minutes later', after(600_000), true],
    ['long after', after(3_600_000), true],
  ])('%s', (_case, now, expected) => {
    expect(isConfirmationExpired(sentAt, now)).toBe(expected);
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
