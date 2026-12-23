import { resolveSvgSize } from './resolve-svg-size';

describe('resolveSvgSize', () => {
  const intrinsic = { width: 300, height: 150 };

  it.each([
    ['both requested', { width: 40, height: 50 }, intrinsic, { width: 40, height: 50 }],
    ['width only, by the intrinsic ratio', { width: 100 }, intrinsic, { width: 100, height: 50 }],
    [
      'height only, by the intrinsic ratio',
      { height: 100 },
      intrinsic,
      { width: 200, height: 100 },
    ],
    ['width only, no intrinsic → square', { width: 70 }, null, { width: 70, height: 70 }],
    ['nothing → intrinsic', {}, intrinsic, { width: 300, height: 150 }],
    ['nothing, no intrinsic → 1024×1024', {}, null, { width: 1024, height: 1024 }],
    ['the largest side', { width: 4096, height: 4096 }, null, { width: 4096, height: 4096 }],
    [
      'a fractional intrinsic is rounded',
      {},
      { width: 37.8, height: 18.9 },
      { width: 38, height: 19 },
    ],
    ['never below one pixel', { width: 1 }, { width: 3000, height: 1 }, { width: 1, height: 1 }],
  ])('%s', (_case, requested, declared, expected) => {
    expect(resolveSvgSize(requested, declared)).toEqual(expected);
  });

  it.each([
    ['a side over 4096', { width: 4097, height: 10 }, null],
    ['a proportional side over 4096', { width: 4000 }, { width: 100, height: 200 }],
    ['an intrinsic side over 4096', {}, { width: 10000, height: 10000 }],
    ['too many pixels', {}, { width: 4096, height: 4097 }],
  ])('%s → null', (_case, requested, declared) => {
    expect(resolveSvgSize(requested, declared)).toBeNull();
  });
});
