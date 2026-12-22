import type { DeletionJobStatus } from './job/deletion-job-status.enum';

export interface AcceptedDeletion {
  jobId: string;
  status: DeletionJobStatus;
}

/** Who asked for the deletion: the log tells the two flows apart. */
export type DeletionOperation = 'admin_deletion' | 'self_deletion';

export type DeletionAcceptResult = 'accepted' | 'already_accepted' | 'requeued';

export type DeletionRejection = 'key_conflict' | 'not_found' | 'last_manager';

/** What the status endpoint tells about a job: never attempts, error codes, tombstone or lease. */
export interface DeletionStatusView {
  jobId: string;
  status: DeletionJobStatus;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

/** A job the worker holds: `leaseUntil` proves it still owns it. */
export interface ClaimedDeletionJob {
  id: string;
  userId: string;
  attempts: number;
  leaseUntil: Date;
}
