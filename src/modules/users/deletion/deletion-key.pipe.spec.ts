import { BadRequestException } from '@nestjs/common';

import { DeletionKeyPipe } from './deletion-key.pipe';

describe('DeletionKeyPipe', () => {
  const pipe = new DeletionKeyPipe('Idempotency-Key');
  const key = '0123456789abcdef0123456789abcdef';

  it('passes exactly 32 lowercase hex characters', () => {
    expect(pipe.transform(key)).toBe(key);
  });

  it.each<[string, unknown]>([
    ['missing', undefined],
    ['empty', ''],
    ['31 characters', key.slice(1)],
    ['33 characters', `${key}0`],
    ['upper case', key.toUpperCase()],
    ['not hex', `${key.slice(1)}g`],
    ['a UUID', '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e'],
    ['a joined duplicate', `${key}, ${key}`],
    ['an array', [key]],
    ['surrounding space', ` ${key}`],
    ['trailing newline', `${key}\n`],
  ])('%s → 400 naming the header', (_name, value) => {
    expect(() => pipe.transform(value)).toThrow(BadRequestException);
    expect(() => pipe.transform(value)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          message: ['Idempotency-Key must be 32 lowercase hex characters'],
        }) as unknown,
      }),
    );
  });
});
