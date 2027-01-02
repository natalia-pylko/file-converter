import { FixedWindowLimiter } from '../common/fixed-window.limiter';
import { EmailChangeMailLimiter } from './email-change-mail.limiter';
import { EmailChangeMailLimitException } from './email-change.exceptions';

describe('EmailChangeMailLimiter', () => {
  const hit = jest.fn();
  const limiter = new EmailChangeMailLimiter({ hit } as unknown as FixedWindowLimiter);

  beforeEach(() => hit.mockReset());

  it('counts 5 letters per user per hour under its own key', async () => {
    hit.mockResolvedValue({ allowed: true });

    await limiter.hit('u1');

    expect(hit).toHaveBeenCalledWith('users:email-change:mail:u1', 5, 3_600_000);
  });

  it('over the limit: 429 with the seconds left', async () => {
    hit.mockResolvedValue({ allowed: false, retryAfterSeconds: 1200 });

    const error = await limiter.hit('u1').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EmailChangeMailLimitException);
    expect((error as EmailChangeMailLimitException).retryAfterSeconds).toBe(1200);
  });
});
