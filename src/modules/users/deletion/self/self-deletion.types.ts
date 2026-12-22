/** Why a self deletion request was refused; for the log only. */
export type SelfDeletionLogReason = 'user_inactive' | 'job_exists' | 'cooldown' | 'mail_limit';
