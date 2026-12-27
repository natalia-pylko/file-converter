import { isPhotoKey } from './is-photo-key';

describe('isPhotoKey', () => {
  it.each(['a'.repeat(32), 'k1', 'abc.webp', 'A_b-1', 'x'.repeat(255)])('accepts %j', (key) => {
    expect(isPhotoKey(key)).toBe(true);
  });

  it.each([
    '',
    '.',
    '..',
    '.photo-storage',
    '../secret',
    'a/b',
    'a\\b',
    'a b',
    'ключ',
    'k.tmp-1',
    'x'.repeat(256),
  ])('rejects %j', (key) => {
    expect(isPhotoKey(key)).toBe(false);
  });
});
