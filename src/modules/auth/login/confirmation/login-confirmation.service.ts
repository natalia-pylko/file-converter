import { HttpException, Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { errorCodeOf } from '@/core/logging/error-code';
import { MailService } from '@/core/mail/mail.service';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import type {
  ChallengeLogRef,
  ChallengeRef,
  ChallengeRejectReason,
} from '@/modules/auth/audit/auth-audit.types';
import { InvalidCredentialsException } from '@/modules/auth/auth.exceptions';
import { generateSecret } from '@/core/email-challenge/challenge-secrets';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { parseLinkToken } from '@/core/email-challenge/link-token';
import { ConfirmationRequiredResponseDto } from '@/core/email-challenge/confirmation-required-response.dto';
import {
  InvalidConfirmationException,
  ResendCooldownException,
} from '@/core/email-challenge/email-challenge.exceptions';
import { MAX_ATTEMPTS, secondsUntilResend } from '@/core/email-challenge/email-challenge.policy';
import { TokenService } from '@/modules/auth/tokens/token.service';
import type { TokenPair } from '@/modules/auth/tokens/token.types';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import type { LoginConfirmBody } from './dto/login-confirm-body';
import { LoginChallengeConsumedReason } from './challenge/login-challenge-consumed-reason.enum';
import { LoginChallenge } from './challenge/login-challenge.entity';
import {
  RejectKind,
  Rejection,
  consumedRejection,
  rejectionOf,
} from './challenge/login-challenge.policy';
import { LoginChallengesRepository } from './challenge/login-challenges.repository';
import { loginConfirmationEmail } from './login-confirmation-mail';
import { LoginConfirmationSecretService } from './login-confirmation-secret.service';
import { LoginConfirmationSettings } from './login-confirmation-settings';
import {
  LoginAttemptsExhaustedException,
  LoginConfirmationEmailNotSentException,
} from './login-confirmation.exceptions';

const refOf = (challenge: LoginChallenge): ChallengeRef => ({
  userId: challenge.userId,
  attemptId: challenge.id,
  method: challenge.method,
});

/** What the client sent, the same shape for a code and a link. */
interface ConfirmInput {
  attemptId: string;
  method: ConfirmationMethod;
  secret: string;
}

/**
 * Returned, not thrown: a throw inside @Transactional would roll back `attempts + 1`
 * and the consumed attempt. `kind` picks the status, `reason` goes to the log only.
 */
type Rejected = { kind: RejectKind; reason: ChallengeRejectReason; ref: ChallengeLogRef };

type ConfirmOutcome = { kind: 'confirmed'; ref: ChallengeRef; pair: TokenPair } | Rejected;

type ResendOutcome =
  | { kind: 'resent'; challenge: LoginChallenge; email: string; secret: string }
  | Rejected;

/** The attempt passed its rule and the user is active: both rows are locked till COMMIT. */
interface LockedAttempt {
  kind: 'locked';
  challenge: LoginChallenge;
  email: string;
  ref: ChallengeRef;
  now: Date;
}

/** Confirm checks method + expiry + closed, resend only closed (an expired attempt may get a new letter). */
type AttemptRule = (challenge: LoginChallenge, now: Date) => Rejection | null;

const notFound = (attemptId: string): Rejected => ({
  kind: 'invalid',
  reason: 'not_found',
  ref: { attemptId },
});

const inputOf = (body: LoginConfirmBody): ConfirmInput =>
  'token' in body
    ? { ...attemptOfToken(body.token), method: ConfirmationMethod.MagicLink }
    : { attemptId: body.attemptId, secret: body.code, method: ConfirmationMethod.Otp };

function attemptOfToken(token: string): { attemptId: string; secret: string } {
  const { challengeId, secret } = parseLinkToken(token);
  return { attemptId: challengeId, secret };
}

/** The email step of login (course 1.3.1 steps 6–8, 1.3.2). */
@Injectable()
export class LoginConfirmationService {
  constructor(
    private readonly challenges: LoginChallengesRepository,
    private readonly users: UsersService,
    private readonly secrets: LoginConfirmationSecretService,
    private readonly mail: MailService,
    private readonly settings: LoginConfirmationSettings,
    private readonly audit: AuthAudit,
    private readonly tokens: TokenService,
  ) {}

  /** After the right password: a new attempt and a letter instead of the cookies. */
  async start(userId: string, email: string): Promise<ConfirmationRequiredResponseDto> {
    // Cheap check without locks: most repeats stop here, before a transaction.
    const open = await this.challenges.findOpenByUserId(userId);
    this.throwIfCoolingDown(open);

    const method = this.settings.method;
    const secret = generateSecret(method);
    const challenge = await this.replaceOpenAttempt(userId, method, this.secrets.hash(secret));
    this.audit.challengeCreated(refOf(challenge));

    // After COMMIT: a rollback cannot recall a letter that already went out.
    await this.sendLetter(email, challenge, secret);
    return ConfirmationRequiredResponseDto.of(challenge);
  }

  /** Lock order user → attempt everywhere, so two requests never wait for each other in a cycle. */
  @Transactional()
  private async replaceOpenAttempt(
    userId: string,
    method: ConfirmationMethod,
    secretHash: string,
  ): Promise<LoginChallenge> {
    const user = await this.users.findStatusByIdWithLock(userId);
    if (user?.status !== UserStatus.Active) {
      // Blocked between the password check and here: same 401 as login, nothing written.
      this.audit.loginFailed({ userId }, 'user_inactive');
      throw new InvalidCredentialsException();
    }

    const open = await this.challenges.findOpenByUserIdWithLock(userId);
    // Again under the lock: a parallel login may have sent a letter after the first check.
    this.throwIfCoolingDown(open);
    const now = new Date();
    if (open) {
      await this.challenges.consume(open.id, LoginChallengeConsumedReason.Replaced, now);
    }
    return this.challenges.create(userId, method, secretHash, now);
  }

  /** Code or link -> token pair (course 1.3.2); ignores `enabled`, an open attempt can be finished. */
  async confirm(body: LoginConfirmBody): Promise<TokenPair> {
    const input = inputOf(body);
    const outcome = await this.forAttempt(input.attemptId, (userId) =>
      this.confirmInTransaction(userId, input),
    );
    if (outcome.kind !== 'confirmed') {
      throw this.rejected(outcome);
    }
    this.audit.challengeConfirmed(outcome.ref);
    this.audit.loginSucceeded(outcome.ref.userId);
    return outcome.pair;
  }

  /** Attempt rules first (no writes), then the user, then the secret. */
  @Transactional()
  private async confirmInTransaction(userId: string, input: ConfirmInput): Promise<ConfirmOutcome> {
    const locked = await this.lockAttempt(userId, input.attemptId, (challenge, now) =>
      rejectionOf(challenge, input.method, now),
    );
    if (locked.kind !== 'locked') {
      return locked;
    }
    const { challenge, ref, now } = locked;
    if (!this.secrets.matches(input.secret, challenge.secretHash)) {
      return {
        kind: 'invalid',
        reason: await this.countWrongTry(challenge, input.method, now),
        ref,
      };
    }

    // Signed before COMMIT: a signing error rolls the attempt back, it can be confirmed again.
    const pair = await this.tokens.issuePair(challenge.userId);
    await this.challenges.consume(challenge.id, LoginChallengeConsumedReason.Confirmed, now);
    return { kind: 'confirmed', ref, pair };
  }

  /** Same attempt, new letter (course 1.3.2): new secret of the attempt's own method, attempts back to 0. */
  async resend(attemptId: string): Promise<ConfirmationRequiredResponseDto> {
    const outcome = await this.forAttempt(attemptId, (userId) =>
      this.resendInTransaction(userId, attemptId),
    );
    if (outcome.kind !== 'resent') {
      throw this.rejected(outcome);
    }
    const { challenge, email, secret } = outcome;
    this.audit.challengeResent(refOf(challenge));

    // After COMMIT, as in start: the new hash stays even if SMTP fails, the pause is not reset.
    await this.sendLetter(email, challenge, secret);
    return ConfirmationRequiredResponseDto.of(challenge);
  }

  @Transactional()
  private async resendInTransaction(userId: string, attemptId: string): Promise<ResendOutcome> {
    const locked = await this.lockAttempt(userId, attemptId, consumedRejection);
    if (locked.kind !== 'locked') {
      return locked;
    }
    const { challenge, email, now } = locked;
    // Nothing is written yet: this throw rolls nothing back.
    this.throwIfCoolingDown(challenge);

    const secret = generateSecret(challenge.method);
    const secretHash = this.secrets.hash(secret);
    await this.challenges.replaceSecret(challenge.id, secretHash, now);
    return {
      kind: 'resent',
      challenge: { ...challenge, secretHash, lastSentAt: now, attempts: 0 },
      email,
      secret,
    };
  }

  /** No lock here: only to know which user to lock first (user, then attempt). */
  private async forAttempt<O>(
    attemptId: string,
    inTransaction: (userId: string) => Promise<O>,
  ): Promise<O | Rejected> {
    const userId = await this.challenges.findUserId(attemptId);
    return userId ? inTransaction(userId) : notFound(attemptId);
  }

  /** Runs inside the caller's transaction: locks user → attempt, applies the rule, closes it for an inactive user. */
  private async lockAttempt(
    userId: string,
    attemptId: string,
    rule: AttemptRule,
  ): Promise<LockedAttempt | Rejected> {
    const user = await this.users.findStatusByIdWithLock(userId);
    const challenge = await this.challenges.findByIdWithLock(attemptId);
    // After the locks: a request that waited for them must not use its arrival time.
    const now = new Date();
    if (!challenge) {
      return notFound(attemptId);
    }

    const ref = refOf(challenge);
    const rejection = rule(challenge, now);
    if (rejection) {
      return { ...rejection, ref };
    }
    if (user?.status !== UserStatus.Active) {
      await this.challenges.consume(challenge.id, LoginChallengeConsumedReason.UserInactive, now);
      return { kind: 'inactive', reason: 'user_inactive', ref };
    }
    return { kind: 'locked', challenge, email: user.email, ref, now };
  }

  /** Logs the refusal and picks its exception; an inactive user gets the login 401 (course 1.4). */
  private rejected(outcome: Rejected): HttpException {
    this.audit.challengeRejected(outcome.reason, outcome.ref);
    switch (outcome.kind) {
      case 'exhausted':
        return new LoginAttemptsExhaustedException();
      case 'inactive':
        return new InvalidCredentialsException();
      case 'invalid':
        return new InvalidConfirmationException();
    }
  }

  /** Runs inside the caller's transaction. Only codes count: a 43-char link secret can't be guessed in 5 tries. */
  private async countWrongTry(
    challenge: LoginChallenge,
    method: ConfirmationMethod,
    now: Date,
  ): Promise<'wrong_secret' | 'attempts_exhausted'> {
    if (method !== ConfirmationMethod.Otp) {
      return 'wrong_secret';
    }
    await this.challenges.incrementAttempts(challenge.id);
    if (challenge.attempts + 1 < MAX_ATTEMPTS) {
      return 'wrong_secret';
    }
    await this.challenges.consume(
      challenge.id,
      LoginChallengeConsumedReason.AttemptsExhausted,
      now,
    );
    return 'attempts_exhausted';
  }

  private throwIfCoolingDown(open: LoginChallenge | null): void {
    const waitSeconds = open ? secondsUntilResend(open.lastSentAt, new Date()) : 0;
    if (open && waitSeconds > 0) {
      this.audit.challengeRejected('cooldown', refOf(open));
      throw new ResendCooldownException(waitSeconds);
    }
  }

  /** The pause is not reset on failure (course): resend or a new login after it sends again. */
  private async sendLetter(
    email: string,
    challenge: LoginChallenge,
    secret: string,
  ): Promise<void> {
    const letter = loginConfirmationEmail({
      to: email,
      method: challenge.method,
      attemptId: challenge.id,
      secret,
      confirmUrl: this.settings.confirmUrl,
    });
    try {
      await this.mail.send(letter);
    } catch (error) {
      this.audit.challengeEmailFailed(refOf(challenge), errorCodeOf(error));
      throw new LoginConfirmationEmailNotSentException(
        challenge,
        secondsUntilResend(challenge.lastSentAt, new Date()),
      );
    }
  }
}
