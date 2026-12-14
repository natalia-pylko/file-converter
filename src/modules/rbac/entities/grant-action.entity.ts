import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';

import { Grant } from './grant.entity';
import { PermissionAction } from './permission-action.entity';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const GRANT_ACTIONS_PERMISSION_ACTION_FK = 'fk_grant_actions_permission_action_id';

@Entity('grant_actions')
export class GrantAction {
  @PrimaryColumn({ name: 'grant_id', type: 'uuid', primaryKeyConstraintName: 'pk_grant_actions' })
  grantId: string;

  /** The pk (grant_id, permission_action_id) does not cover lookups by action alone. */
  @Index('ix_grant_actions_permission_action_id')
  @PrimaryColumn({
    name: 'permission_action_id',
    type: 'uuid',
    primaryKeyConstraintName: 'pk_grant_actions',
  })
  permissionActionId: string;

  @ManyToOne(() => Grant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'grant_id', foreignKeyConstraintName: 'fk_grant_actions_grant_id' })
  grant?: Grant;

  @ManyToOne(() => PermissionAction, { onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'permission_action_id',
    foreignKeyConstraintName: GRANT_ACTIONS_PERMISSION_ACTION_FK,
  })
  permissionAction?: PermissionAction;
}
