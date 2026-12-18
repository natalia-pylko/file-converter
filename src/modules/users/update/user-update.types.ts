import type { UserReadKind } from '../view/user-read.limiter';
import type { ProfileRow } from '../users.types';
import type { UserStatus } from '../user-status.enum';

/** Who changes whom: own profile or someone else's (same split as reads). */
export type UserUpdateKind = UserReadKind;

export type UpdatedField = 'displayName' | 'email' | 'status';

export interface UpdateContext {
  actorUserId: string;
  operation: string;
  kind: UserUpdateKind;
}

/** Ids, field names and timing only. */
export interface UpdateLogFields extends UpdateContext {
  targetUserId?: string;
  fields?: UpdatedField[];
  durationMs?: number;
}

/** What the transaction decided; logged only after COMMIT. */
export interface UpdateOutcome {
  row: ProfileRow;
  changed: UpdatedField[];
  previousStatus: UserStatus;
}

export type UpdateRejection = 'not_found' | 'not_editable' | 'email_taken' | 'last_manager';
