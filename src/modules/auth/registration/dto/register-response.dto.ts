import { ApiProperty } from '@nestjs/swagger';

import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';

/** What the client gets after registration: no password, hash or tokens. */
export class RegisterResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'email', example: 'user@example.com' })
  email: string;

  @ApiProperty({ enum: UserStatus, enumName: 'UserStatus', example: UserStatus.Active })
  status: UserStatus;

  static fromUser(user: User): RegisterResponseDto {
    const dto = new RegisterResponseDto();
    dto.id = user.id;
    dto.email = user.email;
    dto.status = user.status;
    return dto;
  }
}
