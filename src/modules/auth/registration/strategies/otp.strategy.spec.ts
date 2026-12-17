import * as crypto from 'node:crypto';

import { ConfirmationMethod } from '@/modules/auth/registration/confirmation-method.enum';

import { OtpStrategy } from './otp.strategy';

jest.mock('node:crypto', () => ({
  ...jest.requireActual<typeof crypto>('node:crypto'),
  randomInt: jest.fn(),
}));

describe('OtpStrategy', () => {
  const strategy = new OtpStrategy();
  const randomInt = jest.mocked(crypto.randomInt) as unknown as jest.Mock<number>;

  beforeEach(() => {
    randomInt.mockReset();
  });

  it('is the otp method', () => {
    expect(strategy.method).toBe(ConfirmationMethod.Otp);
  });

  it('generates 6 digits from a cryptographic source', () => {
    randomInt.mockReturnValue(987654);

    expect(strategy.generateSecret()).toBe('987654');
    expect(randomInt).toHaveBeenCalledWith(0, 1_000_000);
  });

  it('keeps leading zeros', () => {
    randomInt.mockReturnValue(4217);

    expect(strategy.generateSecret()).toBe('004217');
  });

  it('puts the code and its lifetime into the letter', () => {
    const letter = strategy.buildEmail('user@example.com', '004217');

    expect(letter.to).toBe('user@example.com');
    expect(letter.text).toContain('004217');
    expect(letter.text).toContain('10 minutes');
  });
});
