import { detectImageFormat } from './detect-image-format';

const chunk = (type: string, data = Buffer.alloc(0)): Buffer => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, data, Buffer.alloc(4)]);
};
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (...chunks: Buffer[]) => Buffer.concat([PNG_SIG, ...chunks]);

describe('detectImageFormat', () => {
  it.each([
    ['jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])],
    ['png', png(chunk('IHDR', Buffer.alloc(13)))],
    ['webp', Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1')],
  ])('recognises %s by its signature', (format, bytes) => {
    expect(detectImageFormat(bytes)).toBe(format);
  });

  it.each([
    ['gif', Buffer.from('GIF89a', 'latin1')],
    ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a RIFF that is not WebP', Buffer.from('RIFF\x10\x00\x00\x00WAVEfmt ', 'latin1')],
    ['too short', Buffer.from([0xff, 0xd8])],
    ['empty', Buffer.alloc(0)],
  ])('rejects %s', (_case, bytes) => {
    expect(detectImageFormat(bytes)).toBeNull();
  });
});
