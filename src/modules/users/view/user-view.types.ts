import type { TargetKind } from '../common/target-kind';

/** Who reads what, for the audit events; the lookup itself needs only the target id. */
export interface ReadContext {
  actorUserId: string;
  operation: string;
  kind: TargetKind;
}
