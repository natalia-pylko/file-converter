import { UserStatus } from './user-status.enum';

/** Statuses in which the profile and the photo can be changed. */
export const EDITABLE_USER_STATUSES: readonly UserStatus[] = [
  UserStatus.Active,
  UserStatus.Blocked,
];
