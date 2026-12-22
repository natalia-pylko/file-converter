/** `code` is a safe machine code: never an id, a key or a path. */
export type EraseResult =
  | { status: 'succeeded' }
  | { status: 'retryable_failure' | 'permanent_failure'; code: string };

/** A module that keeps user data registers one; it must be idempotent. */
export interface UserDataEraser {
  readonly name: string;
  /** Tables linked to `users` that this eraser cleans. */
  readonly tables: readonly string[];
  eraseUserData(userId: string, deletionJobId: string): Promise<EraseResult>;
}
