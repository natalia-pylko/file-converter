/** Why a self deletion challenge can no longer be confirmed (course 3.1.6, 1.3.1–1.3.2). */
export enum DeletionConsumedReason {
  Confirmed = 'confirmed',
  Replaced = 'replaced',
  AttemptsExhausted = 'attempts_exhausted',
  UserInactive = 'user_inactive',
  /** A deletion job already exists: started by an admin or by another confirm. */
  JobExists = 'job_exists',
  /** The letter went to an address that is no longer the user's. */
  EmailChanged = 'email_changed',
}
