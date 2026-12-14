import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, ValidateIf } from 'class-validator';

import { RBAC_ACTIONS_MAX } from '../rbac-admin.constants';
import { RbacNames } from '../rbac-name.decorator';

/** POST and PUT: PUT replaces the pair and the action list. */
export class GrantBodyDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  roleId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  permissionId: string;

  @ApiProperty({
    type: [String],
    required: false,
    maxItems: RBAC_ACTIONS_MAX,
    uniqueItems: true,
    example: ['read'],
    description:
      'Missing or empty: every current and future action of the permission. Otherwise unique ' +
      'actions of this permission (another permission’s action is 400).',
  })
  // Only a missing key means «all»; null is a malformed body (400).
  @ValidateIf((_body, value) => value !== undefined)
  @RbacNames(0)
  actions?: string[];
}
