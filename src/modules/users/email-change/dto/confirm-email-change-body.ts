import { ConfirmBodyPipe } from '@/core/email-challenge/confirm-body.pipe';

import { ConfirmEmailChangeLinkDto } from './confirm-email-change-link.dto';
import { ConfirmEmailChangeOtpDto } from './confirm-email-change-otp.dto';

export type ConfirmEmailChangeBody = ConfirmEmailChangeOtpDto | ConfirmEmailChangeLinkDto;

/** Exactly one variant (course 1.3.3): token, or challengeId with code. */
export const confirmEmailChangeBodyPipe = new ConfirmBodyPipe(
  ConfirmEmailChangeOtpDto,
  ConfirmEmailChangeLinkDto,
  'challengeId',
);
