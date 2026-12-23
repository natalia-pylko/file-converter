import { isAnimatedPng } from './is-animated-png';

const chunk = (type: string, data = Buffer.alloc(0)): Buffer => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, data, Buffer.alloc(4)]);
};
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (...chunks: Buffer[]) => Buffer.concat([PNG_SIG, ...chunks]);

describe('isAnimatedPng', () => {
  it('finds acTL before the first IDAT', () => {
    expect(
      isAnimatedPng(
        png(chunk('IHDR', Buffer.alloc(13)), chunk('acTL', Buffer.alloc(8)), chunk('IDAT')),
      ),
    ).toBe(true);
  });

  it('a still PNG has no acTL', () => {
    expect(isAnimatedPng(png(chunk('IHDR', Buffer.alloc(13)), chunk('IDAT'), chunk('IEND')))).toBe(
      false,
    );
  });

  it('acTL after IDAT is not looked at', () => {
    expect(isAnimatedPng(png(chunk('IHDR', Buffer.alloc(13)), chunk('IDAT'), chunk('acTL')))).toBe(
      false,
    );
  });

  it('stops on a truncated chunk', () => {
    expect(isAnimatedPng(Buffer.concat([PNG_SIG, Buffer.from([0, 0, 0, 13])]))).toBe(false);
  });
});
