import type { DeletionJobStatus } from './job/deletion-job-status.enum';

export interface AcceptedDeletion {
  jobId: string;
  status: DeletionJobStatus;
}

export type DeletionAcceptResult = 'accepted' | 'already_accepted' | 'requeued';

export type DeletionRejection = 'key_conflict' | 'not_found' | 'last_manager';
