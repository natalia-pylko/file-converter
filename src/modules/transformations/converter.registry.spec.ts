import { ConverterRegistry } from './converter.registry';
import type { Converter } from './converter.types';
import { TransformationType } from './transformation-type.enum';

const converter = (type: TransformationType, source: string, target: string): Converter => ({
  type,
  source,
  target,
  convert: () => Promise.resolve({ ok: false, code: 'internal_error' }),
});

describe('ConverterRegistry', () => {
  let registry: ConverterRegistry;

  beforeEach(() => {
    registry = new ConverterRegistry();
  });

  it('finds a pair by type, source and target; the reverse pair is another one', () => {
    const csvToJson = converter(TransformationType.File, 'csv', 'json');
    registry.register(csvToJson);

    expect(registry.find(TransformationType.File, 'csv', 'json')).toBe(csvToJson);
    expect(registry.find(TransformationType.File, 'json', 'csv')).toBeUndefined();
    expect(registry.find(TransformationType.Image, 'csv', 'json')).toBeUndefined();
  });

  it('refuses the same pair twice and keeps the first', () => {
    const first = converter(TransformationType.File, 'csv', 'json');
    registry.register(first);

    expect(() => registry.register(converter(TransformationType.File, 'csv', 'json'))).toThrow(
      /already registered/,
    );
    expect(registry.find(TransformationType.File, 'csv', 'json')).toBe(first);
  });

  it('lists the directions of one type in the order of registration', () => {
    registry.register(converter(TransformationType.File, 'csv', 'json'));
    registry.register(converter(TransformationType.Image, 'png', 'webp'));
    registry.register(converter(TransformationType.File, 'json', 'csv'));
    registry.register(converter(TransformationType.File, 'csv', 'xml'));

    expect(registry.directions(TransformationType.File)).toEqual([
      { source: 'csv', target: ['json', 'xml'] },
      { source: 'json', target: ['csv'] },
    ]);
  });
});
