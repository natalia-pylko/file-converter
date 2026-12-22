/** Which answer a refused challenge gets: 400, 429, or "a job exists" (409 on resend, the job on confirm). */
export type DeletionRejectKind = 'invalid' | 'exhausted' | 'job_exists';

/** For the log only: the client gets one answer per kind. */
export type DeletionRejectReason =
  | 'not_found'
  | 'consumed'
  | 'attempts_exhausted'
  | 'job_exists'
  | 'method_mismatch'
  | 'expired';

export interface DeletionChallengeRejection {
  kind: DeletionRejectKind;
  reason: DeletionRejectReason;
}
