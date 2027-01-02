import type { UsersAnyAction } from '@/modules/rbac/rbac.types';

import type { TargetKind } from './target-kind';

export interface TargetAccessRequest {
  actorUserId: string;
  targetUserId: string;
  operation: string;
  /** The `users@<action>` needed for someone else's account. */
  anyAction: UsersAnyAction;
  requireAny?: boolean;
  hitLimit: (kind: TargetKind) => Promise<void>;
  onRateLimited: (kind: TargetKind) => void;
}
