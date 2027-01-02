import { readCursorJson } from './read-cursor-json';

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('readCursorJson', () => {
  it('returns a JSON object', () => {
    expect(readCursorJson(encode({ a: 1, b: 'x' }))).toEqual({ a: 1, b: 'x' });
  });

  it.each([
    ['an array', [1, 2]],
    ['null', null],
    ['a number', 42],
  ])('returns null for %s', (_name, value) => {
    expect(readCursorJson(encode(value))).toBeNull();
  });

  it('returns null when a character is not base64url', () => {
    expect(readCursorJson(`${encode({ a: 1 })}!`)).toBeNull();
    expect(readCursorJson('abc!')).toBeNull();
  });

  it('returns null for an empty string and for non-JSON', () => {
    expect(readCursorJson('')).toBeNull();
    expect(readCursorJson(Buffer.from('not json').toString('base64url'))).toBeNull();
  });
});
