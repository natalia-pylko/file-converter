import { ApiProperty } from '@nestjs/swagger';

import type { Role } from '../../../entities/role.entity';

export class RoleDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'editor' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: 'Edits shared content' })
  description: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  static from(role: Role): RoleDto {
    return Object.assign(new RoleDto(), {
      id: role.id,
      name: role.name,
      description: role.description,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    });
  }
}
