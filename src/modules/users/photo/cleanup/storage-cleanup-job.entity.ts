import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../user.entity';
import { CleanupJobReason } from './cleanup-job-reason.enum';
import { CleanupJobStatus } from './cleanup-job-status.enum';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

/** One key at most once: a second enqueue of the same object is a no-op (ON CONFLICT DO NOTHING). */
export const STORAGE_CLEANUP_JOBS_OBJECT_KEY_UNIQUE = 'uq_storage_cleanup_jobs_object_key';

export const STORAGE_CLEANUP_JOBS_USER_ID_FK = 'fk_storage_cleanup_jobs_user_id';

/** One row = one object to delete. No FK on `object_key`: the object outlives the reference to it. */
@Entity('storage_cleanup_jobs')
@Unique(STORAGE_CLEANUP_JOBS_OBJECT_KEY_UNIQUE, ['objectKey'])
@Index('ix_storage_cleanup_jobs_due', ['status', 'nextAttemptAt'])
@Index('ix_storage_cleanup_jobs_user_id', ['userId'])
@Check('ck_storage_cleanup_jobs_attempts', '"attempts" >= 0')
export class StorageCleanupJob {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_storage_cleanup_jobs' })
  id: string;

  /** Never logged: the job id stands for it in the ordinary log. */
  @Column({ name: 'object_key', type: 'varchar', length: 255 })
  objectKey: string;

  /** Whose photo it was; null = unknown (orphan upload). */
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: STORAGE_CLEANUP_JOBS_USER_ID_FK })
  user?: User;

  @Column({ type: 'enum', enum: CleanupJobReason, enumName: 'storage_cleanup_reason' })
  reason: CleanupJobReason;

  @Column({
    type: 'enum',
    enum: CleanupJobStatus,
    enumName: 'storage_cleanup_status',
    default: CleanupJobStatus.Queued,
  })
  status: CleanupJobStatus;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', default: () => 'now()' })
  nextAttemptAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
