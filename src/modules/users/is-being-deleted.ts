import { UserStatus } from './user-status.enum';

/** Deletion accepted or finished: the user's data must not change any more. */
export const isBeingDeleted = (status: UserStatus | undefined): boolean =>
  status === UserStatus.Deleting || status === UserStatus.Deleted;
