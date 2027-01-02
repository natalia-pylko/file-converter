import { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';
import { LetterLimiter } from './letter-limiter';

describe('LetterLimiter', () => {
  const hit = jest.fn();
  const limiter = new LetterLimiter({ hit } as unknown as FixedWindowLimiter);

  beforeEach(() => hit.mockReset());

  it('counts 5 letters per user per hour under the key of the flow', async () => {
    hit.mockResolvedValue({ allowed: true });

    await expect(limiter.hit('email-change', 'u1')).resolves.toEqual({ allowed: true });

    expect(hit).toHaveBeenCalledWith('users:email-change:mail:u1', 5, 3_600_000);
  });

  it('over the limit: tells the caller the seconds left', async () => {
    hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 1200 });

    await expect(limiter.hit('email-change', 'u1')).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 1200,
    });
  });
});
