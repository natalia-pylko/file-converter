/** Which answer a refusal gets: 400, 429 or 409 (course 3.1.5, 1.3.2 step 2 and 1.3.3 step 3). */
export type EmailChangeRejectKind = 'invalid' | 'exhausted' | 'conflict';

/** For the log only: the client gets one answer per kind. */
export type EmailChangeRejectReason =
  | 'not_found'
  | 'consumed'
  | 'attempts_exhausted'
  | 'admin_override'
  | 'email_conflict'
  | 'method_mismatch'
  | 'expired'
  | 'wrong_secret';

export interface EmailChangeRejection {
  kind: EmailChangeRejectKind;
  reason: EmailChangeRejectReason;
}

/** Every reason a refusal is logged with: the challenge reasons plus the start and resend checks. */
export type EmailChangeLogReason =
  | EmailChangeRejectReason
  | 'cooldown'
  | 'mail_limit'
  | 'same_email'
  | 'email_taken'
  | 'user_inactive';

export interface EmailChangeLogFields {
  userId: string;
  challengeId: string;
  method: string;
}

/** A refusal decided inside a transaction: returned, not thrown, so its writes (a closed challenge) commit. */
export interface EmailChangeRefusal {
  kind: EmailChangeRejectKind | 'inactive';
  reason: EmailChangeLogReason;
  fields: Partial<EmailChangeLogFields>;
}
