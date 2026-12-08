import { ConfirmBodyPipe } from '@/modules/auth/email-challenge/confirm-body.pipe';

import { ConfirmMagicLinkDto } from './confirm-magic-link.dto';
import { ConfirmOtpDto } from './confirm-otp.dto';

export type ConfirmBody = ConfirmOtpDto | ConfirmMagicLinkDto;

export const confirmBodyPipe = new ConfirmBodyPipe(ConfirmOtpDto, ConfirmMagicLinkDto);
