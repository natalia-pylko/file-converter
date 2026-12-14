import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

import { RBAC_USER_ROLES_MAX } from '../rbac-admin.constants';

export class UserRolesBodyDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    uniqueItems: true,
    maxItems: RBAC_USER_ROLES_MAX,
    description: 'Replaces all roles of the user; [] removes every role.',
  })
  @IsArray()
  @ArrayMaxSize(RBAC_USER_ROLES_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  roleIds: string[];
}
