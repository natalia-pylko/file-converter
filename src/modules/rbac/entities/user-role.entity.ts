import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';

import { User } from '../../users/user.entity';
import { Role } from './role.entity';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const USER_ROLES_ROLE_FK = 'fk_user_roles_role_id';

@Entity('user_roles')
export class UserRole {
  @PrimaryColumn({ name: 'user_id', type: 'uuid', primaryKeyConstraintName: 'pk_user_roles' })
  userId: string;

  /** The pk (user_id, role_id) does not cover lookups by role_id alone. */
  @Index('ix_user_roles_role_id')
  @PrimaryColumn({ name: 'role_id', type: 'uuid', primaryKeyConstraintName: 'pk_user_roles' })
  roleId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_user_roles_user_id' })
  user?: User;

  @ManyToOne(() => Role, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'role_id', foreignKeyConstraintName: USER_ROLES_ROLE_FK })
  role?: Role;
}
