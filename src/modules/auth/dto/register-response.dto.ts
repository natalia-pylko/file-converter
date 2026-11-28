import { User } from '@/modules/users/user.entity';
import { UserStatus } from '@/modules/users/user-status.enum';

/** What the client gets after registration: no password, hash or tokens. */
export class RegisterResponseDto {
  id: string;
  email: string;
  status: UserStatus;

  static fromUser(user: User): RegisterResponseDto {
    const dto = new RegisterResponseDto();
    dto.id = user.id;
    dto.email = user.email;
    dto.status = user.status;
    return dto;
  }
}
