import { InvalidOptionsException } from '../../transformations.exceptions';
import type { ImageSource, ImageTarget } from '../image-format.types';
import { parseImageOptions } from './parse-image-options';

describe('parseImageOptions', () => {
  // The target of each case gets the other raster format as its source.
  const sourceOf = (target: ImageTarget): ImageSource => (target === 'jpeg' ? 'png' : 'jpeg');

  it.each<[string | undefined, ImageTarget, object]>([
    [undefined, 'jpeg', {}],
    [undefined, 'png', {}],
    ['{}', 'png', {}],
    ['{"quality":1}', 'jpeg', { quality: 1 }],
    ['{"quality":100}', 'jpeg', { quality: 100 }],
    ['{"background":"#ffffff"}', 'jpeg', { background: '#ffffff' }],
    [' {"background":"#A0b1C2","quality":40} ', 'jpeg', { background: '#A0b1C2', quality: 40 }],
  ])('%s for %s', (raw, target, expected) => {
    expect(parseImageOptions(raw, sourceOf(target), target)).toEqual(expected);
  });

  it.each<[string, string, ImageTarget]>([
    ['quality below the range', '{"quality":0}', 'jpeg'],
    ['quality above the range', '{"quality":101}', 'jpeg'],
    ['a fractional quality', '{"quality":1.5}', 'jpeg'],
    ['quality as a string', '{"quality":"85"}', 'jpeg'],
    ['quality null', '{"quality":null}', 'jpeg'],
    ['a short color', '{"background":"#FFF"}', 'jpeg'],
    ['a color name', '{"background":"red"}', 'jpeg'],
    ['a color with a line break', '{"background":"#ffffff\\n"}', 'jpeg'],
    ['a color in an array', '{"background":["#ffffff"]}', 'jpeg'],
    ['quality for PNG, though the JPEG source', '{"quality":85}', 'png'],
    ['background for PNG', '{"background":"#ffffff"}', 'png'],
    ['width of a raster image', '{"width":100}', 'jpeg'],
    ['an unknown field next to a known one', '{"quality":85,"note":1}', 'jpeg'],
    ['__proto__', '{"__proto__":{"quality":85}}', 'jpeg'],
    ['a repeated key', '{"quality":85,"quality":90}', 'jpeg'],
    ['a repeated escaped key', '{"quality":85,"qualit\\u0079":90}', 'jpeg'],
    ['an array', '[]', 'jpeg'],
    ['null', 'null', 'jpeg'],
    ['a number', '85', 'jpeg'],
    ['an empty string', '', 'jpeg'],
    ['broken JSON', '{"quality":85', 'jpeg'],
  ])('refuses %s', (_case, raw, target) => {
    expect(() => parseImageOptions(raw, sourceOf(target), target)).toThrow(InvalidOptionsException);
  });

  it.each<[string, ImageTarget, object]>([
    ['{"width":100}', 'png', { width: 100 }],
    ['{"width":1,"height":4096}', 'png', { width: 1, height: 4096 }],
    [
      '{"height":300,"background":"#000000","quality":50}',
      'jpeg',
      { height: 300, background: '#000000', quality: 50 },
    ],
  ])('svg: %s for %s', (raw, target, expected) => {
    expect(parseImageOptions(raw, 'svg', target)).toEqual(expected);
  });

  it.each<[string, string, ImageTarget]>([
    ['width 0', '{"width":0}', 'png'],
    ['width above the side limit', '{"width":4097}', 'png'],
    ['a fractional height', '{"height":1.5}', 'png'],
    ['width as a string', '{"width":"100"}', 'png'],
    ['background for PNG', '{"background":"#ffffff"}', 'png'],
  ])('svg: refuses %s', (_case, raw, target) => {
    expect(() => parseImageOptions(raw, 'svg', target)).toThrow(InvalidOptionsException);
  });

  it('width of a raster source is refused for every target', () => {
    expect(() => parseImageOptions('{"width":100}', 'png', 'jpeg')).toThrow(
      InvalidOptionsException,
    );
  });

  it('a field of the target is allowed whatever the source', () => {
    expect(parseImageOptions('{"quality":70}', 'png', 'jpeg')).toEqual({ quality: 70 });
  });
});
