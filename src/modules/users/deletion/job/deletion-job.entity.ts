import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../user.entity';
import { DeletionJobStatus } from './deletion-job-status.enum';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const DELETION_JOBS_PRIMARY_KEY = 'pk_deletion_jobs';
export const DELETION_JOBS_USER_ID_UNIQUE = 'uq_deletion_jobs_user_id';
export const DELETION_JOBS_USER_ID_FK = 'fk_deletion_jobs_user_id';
export const DELETION_JOBS_TOMBSTONE_EMAIL_UNIQUE = 'uq_deletion_jobs_tombstone_email';
export const DELETION_JOBS_ID_CHECK = 'ck_deletion_jobs_id';
export const DELETION_JOBS_ATTEMPTS_CHECK = 'ck_deletion_jobs_attempts';
export const DELETION_JOBS_LEASE_CHECK = 'ck_deletion_jobs_lease';
export const DELETION_JOBS_FINISHED_CHECK = 'ck_deletion_jobs_finished';

/** One deletion per user, ever: the row is both the queue entry and the record of the request. */
@Entity('deletion_jobs')
@Unique(DELETION_JOBS_USER_ID_UNIQUE, ['userId'])
@Unique(DELETION_JOBS_TOMBSTONE_EMAIL_UNIQUE, ['tombstoneEmail'])
@Index('ix_deletion_jobs_claim', ['status', 'nextAttemptAt', 'leaseUntil'])
@Check(DELETION_JOBS_ID_CHECK, `"id" ~ '^[0-9a-f]{32}$'`)
@Check(DELETION_JOBS_ATTEMPTS_CHECK, '"attempts" >= 0')
@Check(DELETION_JOBS_LEASE_CHECK, `("lease_until" IS NOT NULL) = ("status" = 'running')`)
@Check(DELETION_JOBS_FINISHED_CHECK, `("finished_at" IS NOT NULL) = ("status" = 'succeeded')`)
export class DeletionJob {
  /** The client's Idempotency-Key, not generated here. */
  @PrimaryColumn({ type: 'char', length: 32, primaryKeyConstraintName: DELETION_JOBS_PRIMARY_KEY })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  /** RESTRICT: the user row stays after anonymization. */
  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: DELETION_JOBS_USER_ID_FK })
  user?: User;

  @Column({
    type: 'enum',
    enum: DeletionJobStatus,
    enumName: 'deletion_job_status',
    default: DeletionJobStatus.Queued,
  })
  status: DeletionJobStatus;

  /** Replaces `users.email` on anonymization; fixed at creation so a retry writes the same one. */
  @Column({ name: 'tombstone_email', type: 'varchar', length: 254 })
  tombstoneEmail: string;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ name: 'lease_until', type: 'timestamptz', nullable: true })
  leaseUntil: Date | null;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt: Date | null;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt: Date | null;

  @Column({ name: 'last_error_code', type: 'varchar', length: 64, nullable: true })
  lastErrorCode: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
