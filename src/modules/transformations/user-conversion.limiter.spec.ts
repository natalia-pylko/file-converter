import type { TransformationsSettings } from './transformations.settings';
import { UserConversionLimiter } from './user-conversion.limiter';

describe('UserConversionLimiter', () => {
  let settings: { maxConcurrentPerUser: number };
  let limiter: UserConversionLimiter;

  beforeEach(() => {
    settings = { maxConcurrentPerUser: 2 };
    limiter = new UserConversionLimiter(settings as TransformationsSettings);
  });

  it('gives a user two slots and refuses the third', () => {
    expect(limiter.tryAcquire('user-1')).toEqual(expect.any(Function));
    expect(limiter.tryAcquire('user-1')).toEqual(expect.any(Function));

    expect(limiter.tryAcquire('user-1')).toBeUndefined();
  });

  it('another user gets a slot while the first one is at the limit', () => {
    limiter.tryAcquire('user-1');
    limiter.tryAcquire('user-1');

    expect(limiter.tryAcquire('user-2')).toEqual(expect.any(Function));
  });

  it('a released slot can be taken again', () => {
    const release = limiter.tryAcquire('user-1');
    limiter.tryAcquire('user-1');

    release?.();

    expect(limiter.tryAcquire('user-1')).toEqual(expect.any(Function));
    expect(limiter.tryAcquire('user-1')).toBeUndefined();
  });

  it('releasing the same slot twice frees only one', () => {
    const release = limiter.tryAcquire('user-1');
    limiter.tryAcquire('user-1');

    release?.();
    release?.();

    expect(limiter.tryAcquire('user-1')).toEqual(expect.any(Function));
    expect(limiter.tryAcquire('user-1')).toBeUndefined();
  });

  it('after every slot is released the user starts from zero', () => {
    const first = limiter.tryAcquire('user-1');
    const second = limiter.tryAcquire('user-1');
    first?.();
    second?.();
    settings.maxConcurrentPerUser = 1;

    expect(limiter.tryAcquire('user-1')).toEqual(expect.any(Function));
    expect(limiter.tryAcquire('user-1')).toBeUndefined();
  });

  it('a limit of one refuses the second slot', () => {
    settings.maxConcurrentPerUser = 1;

    expect(limiter.tryAcquire('user-1')).toEqual(expect.any(Function));
    expect(limiter.tryAcquire('user-1')).toBeUndefined();
  });
});
