import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsUUID } from 'class-validator';

import { IfPresent } from '@/core/validation/if-present.decorator';

import { RBAC_ACTIONS_MAX } from '../../common/rbac-admin.constants';
import { RbacNames } from '../../common/rbac-name.decorator';

/** POST and PUT: PUT replaces the pair and the action list. */
export class GrantBodyDto {
  @ApiProperty({ format: 'uuid' })
  // Postgres compares uuids case-insensitively; one canonical form in checks and responses.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID()
  roleId: string;

  @ApiProperty({ format: 'uuid' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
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
  @IfPresent()
  @RbacNames(0)
  actions?: string[];
}
