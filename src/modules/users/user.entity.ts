import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { UserStatus } from './user-status.enum';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

/** Constraint name is fixed so the code can recognise a duplicate-email error. */
export const USERS_EMAIL_UNIQUE = 'uq_users_email';
export const USERS_DISPLAY_NAME_CHECK = 'ck_users_display_name_length';
/** NULLs never conflict: many users without a photo. */
export const USERS_PHOTO_KEY_UNIQUE = 'uq_users_photo_key';
export const USERS_DELETED_ANONYMIZED_CHECK = 'ck_users_deleted_anonymized';

@Entity('users')
@Unique(USERS_EMAIL_UNIQUE, ['email'])
@Unique(USERS_PHOTO_KEY_UNIQUE, ['photoKey'])
@Check(USERS_DISPLAY_NAME_CHECK, 'char_length("display_name") BETWEEN 1 AND 80')
// ::text: migrations share one transaction, where a new enum value may not be usable yet.
@Check(
  USERS_DELETED_ANONYMIZED_CHECK,
  `("password_hash" IS NULL) = ("status"::text = 'deleted') AND ("status"::text <> 'deleted' OR ("display_name" IS NULL AND "photo_key" IS NULL))`,
)
// GET /admin/users: one index per sort order and per search field.
@Index('users_list_created_id_idx', ['createdAt', 'id'])
@Index('users_list_status_created_id_idx', ['status', 'createdAt', 'id'])
@Index('users_list_status_id_created_idx', ['status', 'id', 'createdAt'])
// Expression / text_pattern_ops indexes live only in the migration; declared so that migration:generate does not drop them.
@Index('users_list_email_prefix_idx', { synchronize: false })
@Index('users_list_name_prefix_idx', { synchronize: false })
export class User {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_users' })
  id: string;

  /** Normalized: trimmed and lower-cased before it gets here. 254 = max email length (RFC 5321). */
  @Column({ type: 'varchar', length: 254 })
  email: string;

  /** Argon2id hash string (algorithm, params and salt are inside). Never selected by default; null only once anonymized. */
  @Column({ name: 'password_hash', type: 'varchar', length: 255, nullable: true, select: false })
  passwordHash: string | null;

  @Column({
    type: 'enum',
    enum: UserStatus,
    enumName: 'user_status',
    default: UserStatus.Pending,
  })
  status: UserStatus;

  /** NFC, 1-80 code points, null when not set. The writer (feature 07) normalizes; the CHECK is the last guard. */
  @Column({ name: 'display_name', type: 'varchar', length: 80, nullable: true })
  displayName: string | null;

  /** Opaque storage key of the photo, never a path or URL. Never selected by default, like the password hash. */
  @Column({ name: 'photo_key', type: 'varchar', length: 255, nullable: true, select: false })
  photoKey: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
