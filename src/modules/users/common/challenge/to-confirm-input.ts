import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { parseLinkToken } from '@/core/email-challenge/link-token';

import type { ChallengeConfirmInput } from './challenge.types';
import type { ConfirmChallengeBody } from './dto/confirm-challenge-body';

export function toConfirmInput(body: ConfirmChallengeBody): ChallengeConfirmInput {
  if ('token' in body) {
    return { ...parseLinkToken(body.token), method: ConfirmationMethod.MagicLink };
  }
  return { challengeId: body.challengeId, secret: body.code, method: ConfirmationMethod.Otp };
}
