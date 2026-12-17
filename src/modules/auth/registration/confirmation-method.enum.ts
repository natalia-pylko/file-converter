/** How a new user confirms the email. Values match REGISTRATION_CONFIRMATION_METHOD. */
export enum ConfirmationMethod {
  /** 6-digit code in the letter, sent back together with attemptId. */
  Otp = 'otp',
  /** Link with a one-time token; the frontend posts the token back. */
  MagicLink = 'magic_link',
}
