import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { ConfirmationMethod } from '../../../../core/email-challenge/confirmation-method.enum';
import { User } from '../../user.entity';
import { EmailChangeConsumedReason } from './email-change-consumed-reason.enum';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const EMAIL_CHANGE_CHALLENGES_OPEN_UNIQUE = 'uq_email_change_challenges_user_id_open';

/** Partial UNIQUE: history is kept, but a user has at most one open email change. */
@Entity('email_change_challenges')
@Index(EMAIL_CHANGE_CHALLENGES_OPEN_UNIQUE, ['userId'], {
  unique: true,
  where: '"consumed_at" IS NULL',
})
@Check(
  'ck_email_change_challenges_consumed',
  '("consumed_at" IS NULL) = ("consumed_reason" IS NULL)',
)
export class EmailChangeChallenge {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_email_change_challenges' })
  id: string;

  /** For ON DELETE CASCADE: the partial index covers open challenges only. */
  @Index('ix_email_change_challenges_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'fk_email_change_challenges_user_id',
  })
  user?: User;

  /** Normalized; the letter goes here, `users.email` changes only on confirm. */
  @Column({ name: 'new_email', type: 'varchar', length: 254 })
  newEmail: string;

  /** Fixed at creation: a settings change applies to new challenges only. */
  @Column({ type: 'enum', enum: ConfirmationMethod, enumName: 'confirmation_method' })
  method: ConfirmationMethod;

  @Column({ name: 'secret_hash', type: 'varchar', length: 64 })
  secretHash: string;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  /** Starts both the 10-minute lifetime and the 60 s resend pause. */
  @Index('ix_email_change_challenges_last_sent_at')
  @Column({ name: 'last_sent_at', type: 'timestamptz' })
  lastSentAt: Date;

  @Column({ name: 'consumed_at', type: 'timestamptz', nullable: true })
  consumedAt: Date | null;

  @Column({
    name: 'consumed_reason',
    type: 'enum',
    enum: EmailChangeConsumedReason,
    enumName: 'email_change_consumed_reason',
    nullable: true,
  })
  consumedReason: EmailChangeConsumedReason | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
