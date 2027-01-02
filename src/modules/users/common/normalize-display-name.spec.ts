import {
  DISPLAY_NAME_MAX_CODE_POINTS,
  isValidDisplayName,
  normalizeDisplayName,
} from './normalize-display-name';

describe('normalizeDisplayName', () => {
  it('trims Unicode whitespace, including no-break and ideographic spaces', () => {
    expect(normalizeDisplayName('\u00A0\u3000 Ada \t\n')).toBe('Ada');
  });

  it('turns a decomposed letter into one code point (NFC)', () => {
    const decomposed = 'Rene\u0301';

    expect(normalizeDisplayName(decomposed)).toBe('Ren\u00E9');
  });
});

describe('isValidDisplayName', () => {
  it.each([
    ['one character', 'A'],
    ['the maximum length', 'a'.repeat(DISPLAY_NAME_MAX_CODE_POINTS)],
    ['80 emoji (each is two UTF-16 units)', '😀'.repeat(DISPLAY_NAME_MAX_CODE_POINTS)],
    ['letters of any alphabet', 'Анна Łukasz 李'],
  ])('accepts %s', (_case, value) => {
    expect(isValidDisplayName(value)).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['one over the maximum', 'a'.repeat(DISPLAY_NAME_MAX_CODE_POINTS + 1)],
    ['a NUL character', 'A\u0000B'],
    ['a line break', 'A\nB'],
    ['DEL', 'A\u007FB'],
    ['a C1 control', 'A\u0085B'],
  ])('rejects %s', (_case, value) => {
    expect(isValidDisplayName(value)).toBe(false);
  });
});
