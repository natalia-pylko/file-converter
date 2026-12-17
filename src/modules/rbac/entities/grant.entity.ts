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

import { Permission } from './permission.entity';
import { Role } from './role.entity';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const GRANTS_ROLE_PERMISSION_UNIQUE = 'uq_grants_role_id_permission_id';
export const GRANTS_ROLE_FK = 'fk_grants_role_id';
export const GRANTS_PERMISSION_FK = 'fk_grants_permission_id';

@Entity('grants')
@Unique(GRANTS_ROLE_PERMISSION_UNIQUE, ['roleId', 'permissionId'])
export class Grant {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_grants' })
  id: string;

  @Column({ name: 'role_id', type: 'uuid' })
  roleId: string;

  @ManyToOne(() => Role, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'role_id', foreignKeyConstraintName: GRANTS_ROLE_FK })
  role?: Role;

  /** The unique (role_id, permission_id) does not cover lookups by permission_id alone. */
  @Index('ix_grants_permission_id')
  @Column({ name: 'permission_id', type: 'uuid' })
  permissionId: string;

  @ManyToOne(() => Permission, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'permission_id', foreignKeyConstraintName: GRANTS_PERMISSION_FK })
  permission?: Permission;

  /** true: every action of the permission, now and future; then grant_actions must be empty (checked on load). */
  @Column({ name: 'all_actions', type: 'boolean' })
  allActions: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
