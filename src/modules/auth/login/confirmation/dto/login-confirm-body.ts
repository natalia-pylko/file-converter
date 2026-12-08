import { ConfirmBodyPipe } from '@/modules/auth/email-challenge/confirm-body.pipe';

import { LoginConfirmMagicLinkDto } from './login-confirm-magic-link.dto';
import { LoginConfirmOtpDto } from './login-confirm-otp.dto';

export type LoginConfirmBody = LoginConfirmOtpDto | LoginConfirmMagicLinkDto;

export const loginConfirmBodyPipe = new ConfirmBodyPipe(
  LoginConfirmOtpDto,
  LoginConfirmMagicLinkDto,
);
