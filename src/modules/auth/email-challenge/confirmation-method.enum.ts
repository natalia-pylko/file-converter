/** How the email is confirmed. Values match REGISTRATION_ / LOGIN_EMAIL_CONFIRMATION_METHOD. */
export enum ConfirmationMethod {
  /** 6-digit code in the letter, sent back together with attemptId. */
  Otp = 'otp',
  /** Link with a one-time token; the frontend posts the token back. */
  MagicLink = 'magic_link',
}
