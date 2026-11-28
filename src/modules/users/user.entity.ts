import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { UserStatus } from './user-status.enum';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

/** Constraint name is fixed so the code can recognise a duplicate-email error. */
export const USERS_EMAIL_UNIQUE = 'uq_users_email';

@Entity('users')
@Unique(USERS_EMAIL_UNIQUE, ['email'])
export class User {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_users' })
  id: string;

  /** Normalized: trimmed and lower-cased before it gets here. 254 = max email length (RFC 5321). */
  @Column({ type: 'varchar', length: 254 })
  email: string;

  /** Argon2id hash string (algorithm, params and salt are inside). Never selected by default. */
  @Column({ name: 'password_hash', type: 'varchar', length: 255, select: false })
  passwordHash: string;

  @Column({
    type: 'enum',
    enum: UserStatus,
    enumName: 'user_status',
    default: UserStatus.Pending,
  })
  status: UserStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
