import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MailModule } from '@/core/mail/mail.module';
import { UsersModule } from '@/modules/users/users.module';

import { PasswordService } from './password/password.service';
import { ConfirmationSecretService } from './registration/confirmation-secret.service';
import { RegistrationChallenge } from './registration/registration-challenge.entity';
import { RegistrationChallengesService } from './registration/registration-challenges.service';
import { RegistrationController } from './registration/registration.controller';
import { RegistrationService } from './registration/registration.service';
import { RegistrationSettings } from './registration/registration-settings';
import { MagicLinkStrategy } from './registration/strategies/magic-link.strategy';
import { OtpStrategy } from './registration/strategies/otp.strategy';

@Module({
  imports: [UsersModule, MailModule, TypeOrmModule.forFeature([RegistrationChallenge])],
  controllers: [RegistrationController],
  providers: [
    RegistrationService,
    PasswordService,
    RegistrationSettings,
    ConfirmationSecretService,
    RegistrationChallengesService,
    OtpStrategy,
    MagicLinkStrategy,
  ],
})
export class AuthModule {}
