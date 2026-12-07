import {
  FailedLoginLimiter,
  LOGIN_FAILURE_LIMIT,
  LOGIN_FAILURE_WINDOW_SECONDS,
} from './failed-login-limiter';

describe('FailedLoginLimiter', () => {
  let limiter: FailedLoginLimiter;
  const email = 'user@example.com';
  const ip = '10.0.0.1';

  const useUp = (e = email, i = ip) => {
    for (let n = 0; n < LOGIN_FAILURE_LIMIT; n++) {
      expect(limiter.tryBegin(e, i)).toBeNull();
    }
  };

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-06T10:00:00Z') });
    limiter = new FailedLoginLimiter();
  });

  afterEach(() => jest.useRealTimers());

  it('allows 5 attempts, then blocks for the rest of the 15-minute window', () => {
    useUp();

    expect(limiter.tryBegin(email, ip)).toBe(LOGIN_FAILURE_WINDOW_SECONDS);
    jest.advanceTimersByTime(60_000);
    expect(limiter.tryBegin(email, ip)).toBe(LOGIN_FAILURE_WINDOW_SECONDS - 60);
  });

  it('a blocked attempt does not extend the window', () => {
    useUp();
    jest.advanceTimersByTime((LOGIN_FAILURE_WINDOW_SECONDS - 1) * 1000);
    expect(limiter.tryBegin(email, ip)).toBe(1);

    jest.advanceTimersByTime(1000);
    expect(limiter.tryBegin(email, ip)).toBeNull();
  });

  it('counts the pair: another IP or another email is not blocked', () => {
    useUp();

    expect(limiter.tryBegin(email, '10.0.0.2')).toBeNull();
    expect(limiter.tryBegin('other@example.com', ip)).toBeNull();
  });

  it('a success clears the pair', () => {
    for (let n = 0; n < LOGIN_FAILURE_LIMIT - 1; n++) {
      limiter.tryBegin(email, ip);
    }
    limiter.succeeded(email, ip);

    useUp();
  });

  it('sweeps expired pairs once many are tracked', () => {
    for (let n = 0; n < 10_000; n++) {
      limiter.tryBegin(`u${n}@example.com`, ip);
    }
    jest.advanceTimersByTime(LOGIN_FAILURE_WINDOW_SECONDS * 1000);

    limiter.tryBegin(email, ip);

    expect((limiter as unknown as { windows: Map<string, unknown> }).windows.size).toBe(1);
  });
});
