import type {
  DeletionRejectKind,
  DeletionRejectReason,
} from '../challenge/deletion-challenge.types';

/** Every reason a refusal is logged with: the challenge reasons plus the start and resend checks. */
export type SelfDeletionLogReason =
  | DeletionRejectReason
  | 'wrong_secret'
  | 'cooldown'
  | 'mail_limit'
  | 'user_inactive';

/** A refusal decided inside a transaction: returned, not thrown, so its writes (a closed challenge) commit. */
export interface SelfDeletionRefusal {
  kind: DeletionRejectKind | 'inactive';
  reason: SelfDeletionLogReason;
}
