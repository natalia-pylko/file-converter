import { isBeingDeleted } from '../is-being-deleted';
import { UserStatus } from '../user-status.enum';
import type { ProfileRow } from '../users.types';
import { SafeProfileDto } from './safe-profile.dto';

/** The photo is shown only for a stored key and a living account (deleting/deleted: cleanup is running). */
export function hasVisiblePhoto(status: UserStatus, photoKey: string | null | undefined): boolean {
  return Boolean(photoKey) && !isBeingDeleted(status);
}

/** Include list, not omit: a column added to `users` later does not reach the response by itself. */
export function projectSafeProfile(row: ProfileRow, publicApiBaseUrl: string): SafeProfileDto {
  return Object.assign(new SafeProfileDto(), {
    id: row.id,
    email: row.email,
    displayName: row.displayName ?? null,
    // `v` changes with every profile write: a replaced photo gets a new URL, so a cached one is never shown.
    photoUrl: hasVisiblePhoto(row.status, row.photoKey)
      ? `${publicApiBaseUrl}/users/${row.id}/photo?v=${row.updatedAt.getTime()}`
      : null,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}
