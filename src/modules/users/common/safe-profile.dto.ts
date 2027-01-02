import { ApiProperty } from '@nestjs/swagger';

import { UserStatus } from '../user-status.enum';

/** The only shape in which a user leaves the API. Built field by field in `projectSafeProfile`. */
export class SafeProfileDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'user@example.com', description: 'Full, normalized; never masked' })
  email: string;

  @ApiProperty({ type: String, nullable: true, example: 'Ana Pérez', description: 'null: not set' })
  displayName: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'https://api.example.com/users/0b9f6c1e-3d2a-4f5b-8c7d-1e2f3a4b5c6d/photo?v=1797616199012',
    description:
      'Protected API route, never a storage address; `v` changes with the profile, so a new photo ' +
      'gets a new URL past the browser cache. null: no photo, or deleting/deleted',
  })
  photoUrl: string | null;

  @ApiProperty({ enum: UserStatus, enumName: 'UserStatus' })
  status: UserStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}
