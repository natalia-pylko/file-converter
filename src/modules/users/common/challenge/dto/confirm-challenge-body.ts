import { ConfirmBodyPipe } from '@/core/email-challenge/confirm-body.pipe';

import { ConfirmChallengeLinkDto } from './confirm-challenge-link.dto';
import { ConfirmChallengeOtpDto } from './confirm-challenge-otp.dto';

export type ConfirmChallengeBody = ConfirmChallengeOtpDto | ConfirmChallengeLinkDto;

/** Exactly one variant: token, or challengeId with code. */
export const confirmChallengeBodyPipe = new ConfirmBodyPipe(
  ConfirmChallengeOtpDto,
  ConfirmChallengeLinkDto,
  'challengeId',
);
