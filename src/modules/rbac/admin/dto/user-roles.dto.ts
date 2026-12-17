import { ApiProperty } from '@nestjs/swagger';

/** Ids only: never the email or other profile fields. */
export class UserRolesDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ type: [String], format: 'uuid', description: 'Sorted' })
  roleIds: string[];

  static of(userId: string, roleIds: readonly string[]): UserRolesDto {
    return Object.assign(new UserRolesDto(), { userId, roleIds: [...roleIds].sort() });
  }
}
