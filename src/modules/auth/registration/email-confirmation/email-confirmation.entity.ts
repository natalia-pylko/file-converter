import {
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

import { User } from '../../../users/user.entity';
import { ConfirmationMethod } from '../../../../core/email-challenge/confirmation-method.enum';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

/** One attempt per user. ManyToOne + UNIQUE, not OneToOne: OneToOne generates a `REL_…` constraint name. */
@Entity('email_confirmations')
@Unique('uq_email_confirmations_user_id', ['userId'])
export class EmailConfirmation {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_email_confirmations' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  /** Only for the foreign key; the service works with `userId`. */
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'fk_email_confirmations_user_id',
  })
  user?: User;

  @Column({ type: 'enum', enum: ConfirmationMethod, enumName: 'confirmation_method' })
  method: ConfirmationMethod;

  /** Not unique: two attempts may get the same 6-digit code. Indexed: a magic link is found by it. */
  @Index('ix_email_confirmations_secret_hash')
  @Column({ name: 'secret_hash', type: 'varchar', length: 64 })
  secretHash: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  /** Wrong code entries; reset to 0 by resend. At 5 no more entries are accepted. */
  @Column({ type: 'int', default: 0 })
  attempts: number;

  /** Resend cooldown starts here. NULL = the last send failed, resend is allowed at once. */
  @Column({ name: 'last_sent_at', type: 'timestamptz', nullable: true })
  lastSentAt: Date | null;

  /** Set on successful confirmation; a used attempt never confirms again (one-time token). */
  @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
