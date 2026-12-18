/** Why an email change challenge can no longer be confirmed (course 3.1.5, 1.3.2–1.3.3). */
export enum EmailChangeConsumedReason {
  Confirmed = 'confirmed',
  Replaced = 'replaced',
  UserInactive = 'user_inactive',
  AttemptsExhausted = 'attempts_exhausted',
  /** An admin set the email directly through PATCH. */
  AdminOverride = 'admin_override',
  /** The new address was taken by someone else before the confirm. */
  EmailConflict = 'email_conflict',
}
