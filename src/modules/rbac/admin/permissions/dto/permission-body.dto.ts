import { ApiProperty } from '@nestjs/swagger';

import {
  RBAC_ACTIONS_MAX,
  RBAC_DESCRIPTION_MAX,
  RBAC_NAME_MAX,
  RBAC_NAME_PATTERN,
} from '../../common/rbac-admin.constants';
import { RbacDescription } from '../../common/rbac-description.decorator';
import { RbacName, RbacNames } from '../../common/rbac-name.decorator';

/** POST and PUT: PUT replaces the fields and the whole action set. */
export class PermissionBodyDto {
  @ApiProperty({
    example: 'reports',
    pattern: RBAC_NAME_PATTERN.source,
    maxLength: RBAC_NAME_MAX,
    description: 'Trimmed and lower-cased by the server; unique.',
  })
  @RbacName()
  name: string;

  @ApiProperty({ required: false, nullable: true, maxLength: RBAC_DESCRIPTION_MAX })
  @RbacDescription()
  description?: string | null;

  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: RBAC_ACTIONS_MAX,
    uniqueItems: true,
    example: ['read', 'export'],
    description:
      'Normalized like names; a repeat after normalization is 400. Removing an action listed ' +
      'in a grant is 409; grants with all actions just lose it.',
  })
  @RbacNames(1)
  actions: string[];
}
