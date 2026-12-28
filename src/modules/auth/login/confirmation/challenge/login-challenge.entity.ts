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

import { User } from '../../../../users/user.entity';
import { ConfirmationMethod } from '../../../../../core/email-challenge/confirmation-method.enum';
import { LoginChallengeConsumedReason } from './login-challenge-consumed-reason.enum';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const LOGIN_CHALLENGES_OPEN_UNIQUE = 'uq_login_challenges_user_id_open';

/** Partial UNIQUE: history is kept, but two parallel logins cannot both open an attempt. */
@Entity('login_challenges')
@Index(LOGIN_CHALLENGES_OPEN_UNIQUE, ['userId'], { unique: true, where: '"consumed_at" IS NULL' })
@Check('ck_login_challenges_consumed', '("consumed_at" IS NULL) = ("consumed_reason" IS NULL)')
export class LoginChallenge {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_login_challenges' })
  id: string;

  /** For ON DELETE CASCADE: the partial index covers open attempts only. */
  @Index('ix_login_challenges_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_login_challenges_user_id' })
  user?: User;

  /** Fixed at creation: a settings change applies to new logins only. */
  @Column({ type: 'enum', enum: ConfirmationMethod, enumName: 'confirmation_method' })
  method: ConfirmationMethod;

  @Column({ name: 'secret_hash', type: 'varchar', length: 64 })
  secretHash: string;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  /** Starts both the 10-minute lifetime and the 60 s resend pause. */
  @Index('ix_login_challenges_last_sent_at')
  @Column({ name: 'last_sent_at', type: 'timestamptz' })
  lastSentAt: Date;

  @Column({ name: 'consumed_at', type: 'timestamptz', nullable: true })
  consumedAt: Date | null;

  @Column({
    name: 'consumed_reason',
    type: 'enum',
    enum: LoginChallengeConsumedReason,
    enumName: 'login_challenge_consumed_reason',
    nullable: true,
  })
  consumedReason: LoginChallengeConsumedReason | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
