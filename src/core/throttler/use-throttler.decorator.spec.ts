import { ExecutionContext } from '@nestjs/common';

import { skipUnlessUsed, ThrottlerName, UseThrottler } from './use-throttler.decorator';

class TestController {
  @UseThrottler(ThrottlerName.Register)
  limited(): void {}

  plain(): void {}
}

/** Minimal ExecutionContext: the throttler only needs the handler (the method function). */
function contextFor(method: keyof TestController): ExecutionContext {
  const handler: unknown = Object.getOwnPropertyDescriptor(TestController.prototype, method)?.value;
  return { getHandler: () => handler } as unknown as ExecutionContext;
}

describe('skipUnlessUsed', () => {
  const skipRegister = skipUnlessUsed(ThrottlerName.Register);

  it('applies the named limit to a handler marked with @UseThrottler', () => {
    expect(skipRegister(contextFor('limited'))).toBe(false);
  });

  it('skips the named limit for any other handler', () => {
    expect(skipRegister(contextFor('plain'))).toBe(true);
  });
});
