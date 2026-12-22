import { checkTree } from './check-tree';
import { ConversionError } from './conversion.error';

const nested = (depth: number): unknown => {
  let value: unknown = 'leaf';
  for (let i = 0; i < depth; i += 1) value = i % 2 ? [value] : { key: value };
  return value;
};

describe('checkTree', () => {
  it('accepts depth 100 and refuses 101', () => {
    expect(() => checkTree(nested(100))).not.toThrow();
    expect(() => checkTree(nested(101))).toThrow(new ConversionError('document_too_complex'));
  });

  it('refuses a cycle', () => {
    const cycle: unknown[] = [];
    cycle.push(cycle);

    expect(() => checkTree(cycle)).toThrow(new ConversionError('document_too_complex'));
  });

  it('counts a shared node every time it is used', () => {
    const shared = 'x'.repeat(1024 * 1024);

    expect(() => checkTree(Array(49).fill(shared))).not.toThrow();
    expect(() => checkTree(Array(51).fill(shared))).toThrow(
      new ConversionError('document_too_complex'),
    );
  });

  it('counts empty strings too: an alias bomb made of them is stopped', () => {
    const inner = Array(10_000).fill('');

    expect(() => checkTree(Array(10_000).fill(inner))).toThrow(
      new ConversionError('document_too_complex'),
    );
  });

  it.each([NaN, Infinity, -Infinity, 2 ** 53, -(2 ** 53)])(
    'refuses the number %s, which would be written with another value',
    (number) => {
      expect(() => checkTree({ a: [number] })).toThrow(
        new ConversionError('unsupported_structure'),
      );
    },
  );

  it('accepts safe numbers, booleans and null', () => {
    expect(() => checkTree([2 ** 53 - 1, -1.5, 0, true, null, ''])).not.toThrow();
  });
});
