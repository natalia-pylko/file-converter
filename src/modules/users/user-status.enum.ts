export enum UserStatus {
  /** Registered, waiting for email confirmation. Email is already taken, login is not allowed yet. */
  Pending = 'pending',
  /** Can log in. */
  Active = 'active',
}
