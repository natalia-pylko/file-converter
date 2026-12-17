import { ApiProperty } from '@nestjs/swagger';

import {
  RBAC_DESCRIPTION_MAX,
  RBAC_NAME_MAX,
  RBAC_NAME_PATTERN,
} from '../../common/rbac-admin.constants';
import { RbacDescription } from '../../common/rbac-description.decorator';
import { RbacName } from '../../common/rbac-name.decorator';

/** POST and PUT: PUT replaces both fields, a missing description becomes null. */
export class RoleBodyDto {
  @ApiProperty({
    example: 'editor',
    pattern: RBAC_NAME_PATTERN.source,
    maxLength: RBAC_NAME_MAX,
    description: 'Trimmed and lower-cased by the server; unique.',
  })
  @RbacName()
  name: string;

  @ApiProperty({
    required: false,
    nullable: true,
    maxLength: RBAC_DESCRIPTION_MAX,
    example: 'Edits shared content',
    description: 'Trimmed; empty or missing is stored as null.',
  })
  @RbacDescription()
  description?: string | null;
}
