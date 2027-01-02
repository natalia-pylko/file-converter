import { ConversionError } from './conversion.error';
import { decodeText } from './decode-text';

describe('decodeText', () => {
  it('decodes UTF-8 and removes one leading BOM', () => {
    expect(decodeText(Buffer.from('Анна 🙂'))).toBe('Анна 🙂');
    expect(decodeText(Buffer.from('\uFEFFАнна'))).toBe('Анна');
  });

  it.each([
    ['UTF-16 LE BOM', Buffer.from([0xff, 0xfe, 0x61, 0x00]), 'invalid_encoding'],
    ['UTF-16 BE BOM', Buffer.from([0xfe, 0xff, 0x00, 0x61]), 'invalid_encoding'],
    ['a Windows-1251 letter', Buffer.from([0x61, 0xc0, 0x61]), 'invalid_encoding'],
    ['a cut multi-byte character', Buffer.from('я').subarray(0, 1), 'invalid_encoding'],
    ['a NUL byte', Buffer.from('a\0b'), 'binary_content'],
    ['a PNG signature with NUL', Buffer.from('89504e470d0a1a0a0000000d', 'hex'), 'binary_content'],
    ['nothing', Buffer.alloc(0), 'invalid_syntax'],
    ['a BOM alone', Buffer.from('\uFEFF'), 'invalid_syntax'],
  ] as const)('refuses %s', (_case, bytes, code) => {
    expect(() => decodeText(bytes)).toThrow(new ConversionError(code));
  });
});
