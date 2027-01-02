import { readSvgSize } from './read-svg-size';

const read = (attributes: Record<string, string>) =>
  readSvgSize(new Map(Object.entries(attributes)));

describe('readSvgSize', () => {
  it.each([
    ['100', 100],
    ['100px', 100],
    [' 50.5 ', 50.5],
    ['1in', 96],
    ['12pt', 16],
    ['1pc', 16],
    ['2.54cm', 96],
  ])('width %s → %d px', (width, px) => {
    expect(read({ width, height: width }).intrinsic).toEqual({ width: px, height: px });
  });

  it('10mm → 96 / 2.54 px', () => {
    expect(read({ width: '10mm', height: '10mm' }).intrinsic?.width).toBeCloseTo(37.795, 3);
  });

  it.each(['100%', '10em', '2ex', '-5', '0', 'abc', '10 px', ''])(
    'width %j is no side',
    (width) => {
      expect(read({ width, height: '50' }).intrinsic).toBeNull();
    },
  );

  it('only a viewBox → its size', () => {
    expect(read({ viewBox: '0 0 300 150' })).toEqual({
      intrinsic: { width: 300, height: 150 },
      viewBox: { width: 300, height: 150 },
    });
  });

  it('a viewBox with commas and negative origin', () => {
    expect(read({ viewBox: '-10,-10, 300,150' }).viewBox).toEqual({ width: 300, height: 150 });
  });

  it.each(['0 0 0 150', '0 0 300', '0 0 -3 150', 'a b c d'])('viewBox %j is none', (viewBox) => {
    expect(read({ viewBox })).toEqual({ intrinsic: null, viewBox: null });
  });

  it('one side and a viewBox → the other by its ratio', () => {
    expect(read({ width: '200', viewBox: '0 0 300 150' }).intrinsic).toEqual({
      width: 200,
      height: 100,
    });
    expect(read({ height: '50', viewBox: '0 0 300 150' }).intrinsic).toEqual({
      width: 100,
      height: 50,
    });
  });

  it('both sides win over the viewBox', () => {
    expect(read({ width: '10', height: '20', viewBox: '0 0 300 150' }).intrinsic).toEqual({
      width: 10,
      height: 20,
    });
  });

  it('one side without a viewBox, or nothing → no intrinsic size', () => {
    expect(read({ width: '200' }).intrinsic).toBeNull();
    expect(read({})).toEqual({ intrinsic: null, viewBox: null });
  });
});
