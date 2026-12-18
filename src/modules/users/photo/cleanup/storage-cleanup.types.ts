import type { CleanupJobReason } from './cleanup-job-reason.enum';

/** A job the worker took: its attempt is already counted and the next one moved forward. */
export interface ClaimedCleanupJob {
  id: string;
  objectKey: string;
  reason: CleanupJobReason;
  attempts: number;
}
