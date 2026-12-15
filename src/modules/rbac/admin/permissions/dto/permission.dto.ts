import { ApiProperty } from '@nestjs/swagger';

import type { Permission } from '../../../entities/permission.entity';

export class PermissionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'reports' })
  name: string;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ type: [String], example: ['export', 'read'], description: 'Sorted' })
  actions: string[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  static from(permission: Permission, actions: readonly string[]): PermissionDto {
    return Object.assign(new PermissionDto(), {
      id: permission.id,
      name: permission.name,
      description: permission.description,
      actions: [...actions].sort(),
      createdAt: permission.createdAt,
      updatedAt: permission.updatedAt,
    });
  }
}
