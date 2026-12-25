import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MailModule } from '@/core/mail/mail.module';
import { RbacModule } from '@/modules/rbac/rbac.module';
import { UsersModule } from '@/modules/users/users.module';

import { AccountChallenges } from './account-challenges';
import { AuthAudit } from './audit/auth-audit';
import { LoginChallenge } from './login/confirmation/challenge/login-challenge.entity';
import { LoginChallengeRevoker } from './login/confirmation/challenge/login-challenge.revoker';
import { LoginChallengesRepository } from './login/confirmation/challenge/login-challenges.repository';
import { LoginConfirmationSecretService } from './login/confirmation/login-confirmation-secret.service';
import { LoginConfirmationSettings } from './login/confirmation/login-confirmation-settings';
import { LoginConfirmationService } from './login/confirmation/login-confirmation.service';
import { FailedLoginLimiter } from './login/failed-login-limiter';
import { LoginController } from './login/login.controller';
import { LoginService } from './login/login.service';
import { PasswordService } from './password/password.service';
import { ConfirmationSecretService } from './registration/email-confirmation/confirmation-secret.service';
import { EmailConfirmation } from './registration/email-confirmation/email-confirmation.entity';
import { EmailConfirmationsService } from './registration/email-confirmation/email-confirmations.service';
import { RegistrationController } from './registration/registration.controller';
import { RegistrationService } from './registration/registration.service';
import { RegistrationSettings } from './registration/registration-settings';
import { MagicLinkStrategy } from './registration/strategies/magic-link.strategy';
import { OtpStrategy } from './registration/strategies/otp.strategy';
import { SessionService } from './session/session.service';
import { AuthCookies } from './tokens/auth-cookies';
import { TokenService } from './tokens/token.service';

@Module({
  imports: [
    UsersModule,
    RbacModule,
    MailModule,
    TypeOrmModule.forFeature([EmailConfirmation, LoginChallenge]),
    // No global secret: TokenService passes the access or refresh key on every call.
    JwtModule.register({}),
  ],
  controllers: [RegistrationController, LoginController],
  providers: [
    RegistrationService,
    PasswordService,
    RegistrationSettings,
    ConfirmationSecretService,
    EmailConfirmationsService,
    OtpStrategy,
    MagicLinkStrategy,
    AuthAudit,
    TokenService,
    AuthCookies,
    SessionService,
    LoginService,
    FailedLoginLimiter,
    LoginChallengesRepository,
    LoginChallengeRevoker,
    LoginConfirmationService,
    LoginConfirmationSettings,
    LoginConfirmationSecretService,
    AccountChallenges,
  ],
  // SessionService, AuthCookies: for AuthorizationGuard; LoginChallengeRevoker: for blocking a user.
  // AccountChallenges, EmailConfirmationsService: for user deletion; LoginChallengesRepository: for retention.
  exports: [
    LoginChallengesRepository,
    SessionService,
    AuthCookies,
    LoginChallengeRevoker,
    AccountChallenges,
    EmailConfirmationsService,
  ],
})
export class AuthModule {}
