import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { linkToken, parseLinkToken } from '@/core/email-challenge/link-token';

import type { ConfirmChallengeLinkDto } from './dto/confirm-challenge-link.dto';
import type { ConfirmChallengeOtpDto } from './dto/confirm-challenge-otp.dto';
import { toConfirmInput } from './to-confirm-input';

const CHALLENGE_ID = '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70';
const SECRET = 'a'.repeat(43);

describe('toConfirmInput', () => {
  it('maps an OTP body', () => {
    const body = { challengeId: CHALLENGE_ID, code: '123456' } as ConfirmChallengeOtpDto;
    expect(toConfirmInput(body)).toEqual({
      challengeId: CHALLENGE_ID,
      secret: '123456',
      method: ConfirmationMethod.Otp,
    });
  });

  it('splits a link token into the challenge id and the secret', () => {
    const body = { token: linkToken(CHALLENGE_ID, SECRET) } as ConfirmChallengeLinkDto;
    expect(toConfirmInput(body)).toEqual({
      challengeId: CHALLENGE_ID,
      secret: SECRET,
      method: ConfirmationMethod.MagicLink,
    });
  });

  it('reads a malformed token exactly as parseLinkToken does (the DTO rejects it earlier)', () => {
    const body = { token: 'no-dot' } as ConfirmChallengeLinkDto;
    expect(toConfirmInput(body)).toEqual({
      ...parseLinkToken('no-dot'),
      method: ConfirmationMethod.MagicLink,
    });
  });
});
