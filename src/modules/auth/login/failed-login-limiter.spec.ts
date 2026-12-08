import {
  FailedLoginLimiter,
  LOGIN_FAILURE_LIMIT,
  LOGIN_FAILURE_WINDOW_SECONDS,
  MAX_TRACKED_PAIRS,
} from './failed-login-limiter';

const MINUTE = 60_000;

describe('FailedLoginLimiter', () => {
  let limiter: FailedLoginLimiter;
  const email = 'user@example.com';
  const ip = '10.0.0.1';

  const attempt = (times: number, e = email, i = ip) => {
    for (let n = 0; n < times; n++) {
      expect(limiter.tryBegin(e, i)).toBeNull();
    }
  };
  const tracked = () => (limiter as unknown as { attempts: Map<string, number[]> }).attempts.size;

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-06T10:00:00Z') });
    limiter = new FailedLoginLimiter();
  });

  afterEach(() => jest.useRealTimers());

  it('allows 5 attempts, then blocks until the oldest one leaves the 15-minute window', () => {
    attempt(LOGIN_FAILURE_LIMIT);

    expect(limiter.tryBegin(email, ip)).toBe(LOGIN_FAILURE_WINDOW_SECONDS);
    jest.advanceTimersByTime(MINUTE);
    expect(limiter.tryBegin(email, ip)).toBe(LOGIN_FAILURE_WINDOW_SECONDS - 60);
  });

  it('sliding window: no burst of 5 more right after the first attempt expires', () => {
    attempt(1);
    jest.advanceTimersByTime(14 * MINUTE + 58_000);
    attempt(LOGIN_FAILURE_LIMIT - 1);
    jest.advanceTimersByTime(2_000);

    // Only the first attempt left the window: one slot, not five.
    attempt(1);
    expect(limiter.tryBegin(email, ip)).toBe(LOGIN_FAILURE_WINDOW_SECONDS - 2);
  });

  it('a blocked attempt is not counted and does not extend the block', () => {
    attempt(LOGIN_FAILURE_LIMIT);
    jest.advanceTimersByTime((LOGIN_FAILURE_WINDOW_SECONDS - 1) * 1000);
    expect(limiter.tryBegin(email, ip)).toBe(1);

    jest.advanceTimersByTime(1000);
    attempt(LOGIN_FAILURE_LIMIT);
  });

  it('counts the pair: another IP or another email is not blocked', () => {
    attempt(LOGIN_FAILURE_LIMIT);

    expect(limiter.tryBegin(email, '10.0.0.2')).toBeNull();
    expect(limiter.tryBegin('other@example.com', ip)).toBeNull();
  });

  it('a success clears the pair', () => {
    attempt(LOGIN_FAILURE_LIMIT - 1);
    limiter.succeeded(email, ip);

    attempt(LOGIN_FAILURE_LIMIT);
  });

  it('release gives the reserved attempt back (the request never checked the password)', () => {
    attempt(LOGIN_FAILURE_LIMIT);
    limiter.release(email, ip);

    attempt(1);
    expect(limiter.tryBegin(email, ip)).not.toBeNull();
  });

  it('release of the only attempt forgets the pair', () => {
    attempt(1);
    limiter.release(email, ip);

    expect(tracked()).toBe(0);
  });

  it('sweeps expired pairs at most once a minute', () => {
    attempt(1, 'old@example.com');
    jest.advanceTimersByTime(LOGIN_FAILURE_WINDOW_SECONDS * 1000);

    attempt(1);
    expect(tracked()).toBe(1);
  });

  /** Straight into the map: 50k pairs through tryBegin take seconds. */
  const fillWithOtherPairs = (count: number, attemptsEach = 1) => {
    const pairs = (limiter as unknown as { attempts: Map<string, number[]> }).attempts;
    for (let n = 0; n < count; n++) {
      pairs.set(
        JSON.stringify([`u${n}@example.com`, ip]),
        Array.from({ length: attemptsEach }, () => Date.now()),
      );
    }
  };

  it('keeps memory bounded: the oldest pair is evicted at the cap', () => {
    fillWithOtherPairs(MAX_TRACKED_PAIRS);

    attempt(1);

    expect(tracked()).toBe(MAX_TRACKED_PAIRS);
  });

  it('a blocked pair is never evicted: a flood of new pairs does not lift the block', () => {
    attempt(LOGIN_FAILURE_LIMIT);
    fillWithOtherPairs(MAX_TRACKED_PAIRS - 1);

    attempt(1, 'new@example.com');

    expect(tracked()).toBe(MAX_TRACKED_PAIRS);
    expect(limiter.tryBegin(email, ip)).toBe(LOGIN_FAILURE_WINDOW_SECONDS);
  });

  it('every tracked pair blocked: a new pair is refused for the window', () => {
    fillWithOtherPairs(MAX_TRACKED_PAIRS, LOGIN_FAILURE_LIMIT);

    expect(limiter.tryBegin(email, ip)).toBe(LOGIN_FAILURE_WINDOW_SECONDS);
    expect(tracked()).toBe(MAX_TRACKED_PAIRS);
  });
});
