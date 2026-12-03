import { Injectable, Logger } from '@nestjs/common';

import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { RegisterDto } from './dto/register.dto';
import { RegisterResponseDto } from './dto/register-response.dto';
import { PasswordService } from './password.service';

/**
 * Registration scenario. Email confirmation (pending + challenge + email) comes in feature 02;
 * until then every new user is active right away. No session/tokens here: login is a separate module.
 */
@Injectable()
export class RegistrationService {
  private readonly logger = new Logger(RegistrationService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly passwordService: PasswordService,
  ) {}

  async register(dto: RegisterDto): Promise<RegisterResponseDto> {
    const passwordHash = await this.passwordService.hash(dto.password);

    // 409 and other failures are logged by the global HttpExceptionFilter.
    const user = await this.usersService.create({
      email: dto.email,
      passwordHash,
      status: UserStatus.Active,
    });

    // Never log the password, its hash or the request body.
    this.logger.log({ message: `Registration succeeded: userId=${user.id}`, userId: user.id });

    return RegisterResponseDto.fromUser(user);
  }
}
