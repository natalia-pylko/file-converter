import { stackFramesOf } from './stack-frames';

describe('stackFramesOf', () => {
  it('keeps the class name and the frames, drops every line of the message', () => {
    const stack = stackFramesOf(new TypeError('first secret\n    at second secret'));

    expect(stack).toMatch(/^TypeError\n\s+at .*stack-frames\.spec\.ts:\d+:\d+/);
    expect(stack).not.toContain('secret');
  });

  it('is undefined for a non-error and for an error without a stack', () => {
    const noStack = Object.assign(new Error('x'), { stack: undefined });

    expect(stackFramesOf('x')).toBeUndefined();
    expect(stackFramesOf(noStack)).toBeUndefined();
  });
});
