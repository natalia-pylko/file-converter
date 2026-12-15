/** Why an attempt can no longer be confirmed; NULL in the DB = still open. */
export enum LoginChallengeConsumedReason {
  Confirmed = 'confirmed',
  Replaced = 'replaced',
  UserInactive = 'user_inactive',
  AttemptsExhausted = 'attempts_exhausted',
}
