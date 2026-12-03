import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MailModule } from '@/core/mail/mail.module';
import { UsersModule } from '@/modules/users/users.module';

import { PasswordService } from './password/password.service';
import { ConfirmationSecretService } from './registration/confirmation-secret.service';
import { EmailConfirmation } from './registration/email-confirmation.entity';
import { EmailConfirmationsService } from './registration/email-confirmations.service';
import { RegistrationController } from './registration/registration.controller';
import { RegistrationService } from './registration/registration.service';
import { RegistrationSettings } from './registration/registration-settings';
import { MagicLinkStrategy } from './registration/strategies/magic-link.strategy';
import { OtpStrategy } from './registration/strategies/otp.strategy';

@Module({
  imports: [UsersModule, MailModule, TypeOrmModule.forFeature([EmailConfirmation])],
  controllers: [RegistrationController],
  providers: [
    RegistrationService,
    PasswordService,
    RegistrationSettings,
    ConfirmationSecretService,
    EmailConfirmationsService,
    OtpStrategy,
    MagicLinkStrategy,
  ],
})
export class AuthModule {}
