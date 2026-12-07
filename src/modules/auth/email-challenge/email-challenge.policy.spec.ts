import { secondsUntilResend } from './email-challenge.policy';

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
