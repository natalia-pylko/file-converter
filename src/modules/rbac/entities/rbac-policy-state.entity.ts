import { Check, Column, Entity, PrimaryColumn, UpdateDateColumn, ValueTransformer } from 'typeorm';

// Relative imports on purpose: the TypeORM CLI loads entity files without the `@/` alias.

export const RBAC_POLICY_STATE_SINGLE_ROW_CHECK = 'ck_rbac_policy_state_single_row';

// pg returns bigint as a string; a policy version stays far below 2^53.
const bigintToNumber: ValueTransformer = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? value : Number(value)),
};

@Entity('rbac_policy_state')
@Check(RBAC_POLICY_STATE_SINGLE_ROW_CHECK, '"id" = 1')
export class RbacPolicyState {
  @PrimaryColumn({ type: 'smallint', primaryKeyConstraintName: 'pk_rbac_policy_state' })
  id: number;

  @Column({ type: 'bigint', transformer: bigintToNumber })
  version: number;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
