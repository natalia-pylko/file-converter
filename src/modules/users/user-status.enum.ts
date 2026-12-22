export enum UserStatus {
  /** Registered, waiting for email confirmation. Email is already taken, login is not allowed yet. */
  Pending = 'pending',
  /** Can log in. */
  Active = 'active',
  /** Locked by an administrator. Cannot log in; the profile stays visible to those with rights. */
  Blocked = 'blocked',
  /** Deletion accepted and tokens already dead; data is being cleaned up in the background. */
  Deleting = 'deleting',
  /** Cleanup and anonymization finished. */
  Deleted = 'deleted',
}
