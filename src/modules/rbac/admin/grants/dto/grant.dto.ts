import { ApiProperty } from '@nestjs/swagger';

import type { Grant } from '../../../entities/grant.entity';

export class GrantDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  roleId: string;

  @ApiProperty({ format: 'uuid' })
  permissionId: string;

  @ApiProperty({ description: 'True: every current and future action; `actions` is then empty' })
  allActions: boolean;

  @ApiProperty({ type: [String], example: ['read'], description: 'Sorted; [] when allActions' })
  actions: string[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  static from(grant: Grant, actions: readonly string[]): GrantDto {
    return Object.assign(new GrantDto(), {
      id: grant.id,
      roleId: grant.roleId,
      permissionId: grant.permissionId,
      allActions: grant.allActions,
      actions: grant.allActions ? [] : [...actions].sort(),
      createdAt: grant.createdAt,
      updatedAt: grant.updatedAt,
    });
  }
}
