import type { UserReadKind } from './user-read.limiter';

/** Who reads what, for the audit events; the lookup itself needs only the target id. */
export interface ReadContext {
  actorUserId: string;
  operation: string;
  kind: UserReadKind;
}
