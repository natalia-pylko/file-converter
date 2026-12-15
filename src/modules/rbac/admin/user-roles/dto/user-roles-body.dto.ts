import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

import { RBAC_USER_ROLES_MAX } from '../../common/rbac-admin.constants';

export class UserRolesBodyDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    uniqueItems: true,
    maxItems: RBAC_USER_ROLES_MAX,
    description: 'Replaces all roles of the user; [] removes every role.',
  })
  // Lower-case first: `AAAA…` and `aaaa…` are one role (a duplicate, 400), as Postgres sees it.
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? (value as unknown[]).map((v) => (typeof v === 'string' ? v.toLowerCase() : v))
      : value,
  )
  @IsArray()
  @ArrayMaxSize(RBAC_USER_ROLES_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  roleIds: string[];
}
