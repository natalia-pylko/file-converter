/** Why an attempt can no longer be confirmed; NULL in the DB = still open. */
export enum LoginChallengeConsumedReason {
  Confirmed = 'confirmed',
  Replaced = 'replaced',
  UserInactive = 'user_inactive',
  AttemptsExhausted = 'attempts_exhausted',
  /** The email changed (admin PATCH or a confirmed email change): a code sent to the old address must not finish a login. */
  EmailChanged = 'email_changed',
}
