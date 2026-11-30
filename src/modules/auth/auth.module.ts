import { Module } from '@nestjs/common';

import { UsersModule } from '@/modules/users/users.module';

import { PasswordService } from './password/password.service';
import { RegistrationController } from './registration/registration.controller';
import { RegistrationService } from './registration/registration.service';

@Module({
  imports: [UsersModule],
  controllers: [RegistrationController],
  providers: [RegistrationService, PasswordService],
})
export class AuthModule {}
