import { Module } from '@nestjs/common';

import { UsersModule } from '@/modules/users/users.module';

import { AuthController } from './auth.controller';
import { PasswordService } from './password.service';
import { RegistrationService } from './registration.service';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [RegistrationService, PasswordService],
})
export class AuthModule {}
