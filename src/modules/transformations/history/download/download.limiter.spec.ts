import { HttpStatus } from '@nestjs/common';

import type { FixedWindowLimiter } from '@/core/throttler/fixed-window.limiter';

import { DownloadRateLimitedException } from './download.exceptions';
import { DownloadLimiter } from './download.limiter';

describe('DownloadLimiter', () => {
  const settings = { limit: 60, windowMs: 60_000 };
  const setup = (hit: jest.Mock) =>
    new DownloadLimiter({ hit } as unknown as FixedWindowLimiter, settings);

  it('counts a download of the user in the configured window', async () => {
    const hit = jest.fn().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });

    await expect(setup(hit).hit('u1')).resolves.toBeUndefined();
    expect(hit).toHaveBeenCalledWith('transformations:download:u1', 60, 60_000);
  });

  it('over the limit: 429 with the time to wait', async () => {
    const hit = jest.fn().mockResolvedValue({ allowed: false, retryAfterSeconds: 17 });

    const refusal: unknown = await setup(hit)
      .hit('u1')
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(DownloadRateLimitedException);
    expect((refusal as DownloadRateLimitedException).getStatus()).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
    expect(refusal).toMatchObject({ retryAfterSeconds: 17 });
  });

  it('a limiter outage is passed on, not taken for a permission', async () => {
    const outage = new Error('redis down');

    await expect(setup(jest.fn().mockRejectedValue(outage)).hit('u1')).rejects.toBe(outage);
  });
});
