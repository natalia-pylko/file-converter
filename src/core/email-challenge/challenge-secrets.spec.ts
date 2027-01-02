import * as crypto from 'node:crypto';

import { generateLinkSecret, generateOtp, generateSecret } from './challenge-secrets';
import { ConfirmationMethod } from './confirmation-method.enum';

jest.mock('node:crypto', () => ({
  ...jest.requireActual<typeof crypto>('node:crypto'),
  randomInt: jest.fn(),
}));

describe('generateOtp', () => {
  const randomInt = jest.mocked(crypto.randomInt) as unknown as jest.Mock<number>;

  beforeEach(() => {
    randomInt.mockReset();
  });

  it('generates 6 digits from a cryptographic source', () => {
    randomInt.mockReturnValue(987654);

    expect(generateOtp()).toBe('987654');
    expect(randomInt).toHaveBeenCalledWith(0, 1_000_000);
  });

  it('keeps leading zeros', () => {
    randomInt.mockReturnValue(4217);

    expect(generateOtp()).toBe('004217');
  });
});

describe('generateLinkSecret', () => {
  it('generates 32 random bytes as 43 URL-safe chars, different every time', () => {
    const secret = generateLinkSecret();

    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(secret, 'base64url')).toHaveLength(32);
    expect(generateLinkSecret()).not.toBe(secret);
  });
});

describe('generateSecret', () => {
  it('gives a 6-digit code for OTP and a 43-char secret for a link', () => {
    jest.mocked(crypto.randomInt as unknown as jest.Mock<number>).mockReturnValue(4217);

    expect(generateSecret(ConfirmationMethod.Otp)).toBe('004217');
    expect(generateSecret(ConfirmationMethod.MagicLink)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
