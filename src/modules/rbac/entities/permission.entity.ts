import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const PERMISSIONS_NAME_UNIQUE = 'uq_permissions_name';

@Entity('permissions')
@Unique(PERMISSIONS_NAME_UNIQUE, ['name'])
export class Permission {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'pk_permissions' })
  id: string;

  @Column({ type: 'varchar', length: 64 })
  name: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  description: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
