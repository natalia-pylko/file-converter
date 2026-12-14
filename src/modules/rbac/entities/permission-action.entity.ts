import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';

import { Permission } from './permission.entity';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const PERMISSION_ACTIONS_NAME_UNIQUE = 'uq_permission_actions_permission_id_name';
export const PERMISSION_ACTIONS_PERMISSION_FK = 'fk_permission_actions_permission_id';

// The unique index (permission_id, name) also serves lookups and the FK by permission_id.
@Entity('permission_actions')
@Unique(PERMISSION_ACTIONS_NAME_UNIQUE, ['permissionId', 'name'])
export class PermissionAction {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_permission_actions' })
  id: string;

  @Column({ name: 'permission_id', type: 'uuid' })
  permissionId: string;

  @ManyToOne(() => Permission, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'permission_id', foreignKeyConstraintName: PERMISSION_ACTIONS_PERMISSION_FK })
  permission?: Permission;

  @Column({ type: 'varchar', length: 64 })
  name: string;
}
