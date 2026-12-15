import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { MailService } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { LoginChallengesRepository } from '@/modules/auth/login/confirmation/challenge/login-challenges.repository';
import { LoginConfirmationSettings } from '@/modules/auth/login/confirmation/login-confirmation-settings';

import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';
import { FakeMailService } from '../../../support/fake-mail.service';

const CONFIRM_URL = 'http://localhost:5174/confirm-login';
const valid = { email: 'user@example.com', password: 'Secret123' };

interface ChallengeRow {
  id: string;
  method: string;
  secret_hash: string;
  attempts: number;
  consumed_reason: string | null;
}

/** Another 6 digits: never the right code by chance. */
const otherCode = (code: string): string => (code === '000000' ? '000001' : '000000');

describe.each([
  [ConfirmationMethod.Otp, (mail: FakeMailService) => mail.lastOtp()],
  [ConfirmationMethod.MagicLink, (mail: FakeMailService) => mail.lastLoginToken().split('.')[1]],
])('POST /auth/login with email confirmation: %s (e2e)', (method, secretFrom) => {
  let app: NestFastifyApplication;
  let mail: FakeMailService;

  const login = (body: object = valid) =>
    app.inject({ method: 'POST', url: '/auth/login', payload: body });
  const rows = () =>
    app.get(DataSource).query<ChallengeRow[]>('SELECT * FROM login_challenges ORDER BY created_at');
  const confirm = (body: object) =>
    app.inject({ method: 'POST', url: '/auth/login/confirm', payload: body });
  const resend = (attemptId: string) =>
    app.inject({ method: 'POST', url: '/auth/login/resend', payload: { attemptId } });
  /** The body the letter gives: a code with the attempt, or the link token. */
  const rightBody = (attemptId: string): object =>
    method === ConfirmationMethod.Otp
      ? { attemptId, code: mail.lastOtp() }
      : { token: mail.lastLoginToken() };
  const wrongBody = (attemptId: string): object =>
    method === ConfirmationMethod.Otp
      ? { attemptId, code: otherCode(mail.lastOtp()) }
      : { token: `${attemptId}.${'A'.repeat(43)}` };
  const loginForAttempt = async (): Promise<string> =>
    (await login()).json<{ attemptId: string }>().attemptId;
  /** Moves the last letter into the past instead of waiting for the pause. */
  const sentSecondsAgo = (seconds: number) =>
    app
      .get(DataSource)
      .query(
        `UPDATE login_challenges SET last_sent_at = now() - make_interval(secs => $1) WHERE consumed_at IS NULL`,
        [seconds],
      );

  // A fresh app per test: rate limit counters live in memory.
  beforeEach(async () => {
    mail = new FakeMailService();
    const settings: LoginConfirmationSettings = { enabled: true, method, confirmUrl: CONFIRM_URL };
    app = await createTestApp({
      overrides: [
        { provide: MailService, useValue: mail },
        { provide: LoginConfirmationSettings, useValue: settings },
      ],
    });
    await truncateTables(app, 'users');
    // Registration confirmation is off in e2e env: the user is active at once.
    await app.inject({ method: 'POST', url: '/auth/register', payload: valid });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('202: attempt and pause in the body, a letter, no cookies', async () => {
    const res = await login();

    expect(res.statusCode).toBe(202);
    const [row] = await rows();
    expect(res.json()).toEqual({
      confirmationRequired: true,
      method,
      attemptId: row.id,
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(mail.sent).toHaveLength(1);
    expect(mail.lastLetter().to).toBe(valid.email);
    if (method === ConfirmationMethod.MagicLink) {
      expect(mail.lastLetter().text).toContain(`${CONFIRM_URL}#token=${row.id}.`);
    }
  });

  it('stores only the HMAC of the secret', async () => {
    await login();

    const [row] = await rows();
    expect(row).toMatchObject({ method, consumed_reason: null });
    expect(row.secret_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.secret_hash).not.toContain(secretFrom(mail));
  });

  it('a second login within 60 s: 429 with Retry-After, no new attempt or letter', async () => {
    await login();

    const res = await login();

    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(55);
    expect(await rows()).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
  });

  it('after the pause: a new attempt, the old one is replaced', async () => {
    const first = (await login()).json<{ attemptId: string }>().attemptId;
    await sentSecondsAgo(61);

    const res = await login();

    expect(res.statusCode).toBe(202);
    expect(res.json<{ attemptId: string }>().attemptId).not.toBe(first);
    expect((await rows()).map((row) => [row.id, row.consumed_reason])).toEqual([
      [first, 'replaced'],
      [res.json<{ attemptId: string }>().attemptId, null],
    ]);
    expect(mail.sent).toHaveLength(2);
  });

  it('SMTP down: 503 with the attempt and the pause; the attempt stays and the pause holds', async () => {
    mail.failNext = true;

    const res = await login();

    expect(res.statusCode).toBe(503);
    const [row] = await rows();
    expect(res.json()).toEqual({
      statusCode: 503,
      error: 'Service Unavailable',
      message: 'Confirmation email could not be sent, try again later',
      code: 'confirmation_email_not_sent',
      confirmationRequired: true,
      method,
      attemptId: row.id,
      retryAfterSeconds: 60,
    });
    expect(row.consumed_reason).toBeNull();
    expect((await login()).statusCode).toBe(429);
  });

  it('the attempt is not saved (DB connection lost): 503, the old attempt stays, no letter', async () => {
    await login();
    await sentSecondsAgo(61);
    jest
      .spyOn(app.get(LoginChallengesRepository), 'create')
      .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

    const res = await login();

    expect(res.statusCode).toBe(503);
    const [row, ...others] = await rows();
    expect(others).toEqual([]);
    expect(row.consumed_reason).toBeNull();
    expect(mail.sent).toHaveLength(1);
    expect((await login()).statusCode).toBe(202);
  });

  it('wrong password: the usual 401, no attempt and no letter', async () => {
    const res = await login({ ...valid, password: 'Wrong1234' });

    expect(res.statusCode).toBe(401);
    expect(await rows()).toHaveLength(0);
    expect(mail.sent).toHaveLength(0);
  });

  it('logs the created attempt without the code, token or email', async () => {
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );

    await login();

    const logged = JSON.stringify(spies.map((spy) => spy.mock.calls));
    expect(logged).toContain('"event":"login_challenge_created"');
    expect(logged).not.toContain(secretFrom(mail));
    expect(logged).not.toContain(valid.email);
  });

  describe('POST /auth/login/confirm', () => {
    /** A well-formed body for an attempt that has no letter. */
    const rightBodyFor = (attemptId: string): object =>
      method === ConfirmationMethod.Otp
        ? { attemptId, code: '004217' }
        : { token: `${attemptId}.${'A'.repeat(43)}` };

    it('the right code or link: 204, both cookies, the attempt confirmed', async () => {
      const attemptId = await loginForAttempt();

      const res = await confirm(rightBody(attemptId));

      expect(res.statusCode).toBe(204);
      const cookies = [res.headers['set-cookie']].flat().join(';');
      expect(cookies).toContain('access_token=');
      expect(cookies).toContain('refresh_token=');
      expect((await rows())[0].consumed_reason).toBe('confirmed');
    });

    it('the same code or link again after success: 400', async () => {
      const attemptId = await loginForAttempt();
      await confirm(rightBody(attemptId));

      expect((await confirm(rightBody(attemptId))).statusCode).toBe(400);
    });

    it('expired (10 min after the letter): 400, the try is not counted', async () => {
      const attemptId = await loginForAttempt();
      await sentSecondsAgo(600);

      const res = await confirm(wrongBody(attemptId));

      expect(res.statusCode).toBe(400);
      expect((await rows())[0]).toMatchObject({ attempts: 0, consumed_reason: null });
    });

    it('5 wrong tries: 400 each; OTP then 429 even with the right code, a link is not counted', async () => {
      const attemptId = await loginForAttempt();

      for (let i = 0; i < 5; i++) {
        expect((await confirm(wrongBody(attemptId))).statusCode).toBe(400);
      }
      const res = await confirm(rightBody(attemptId));

      if (method === ConfirmationMethod.Otp) {
        expect(res.statusCode).toBe(429);
        expect((await rows())[0]).toMatchObject({
          attempts: 5,
          consumed_reason: 'attempts_exhausted',
        });
      } else {
        expect(res.statusCode).toBe(204);
        expect((await rows())[0].attempts).toBe(0);
      }
    });

    it('the old code or link after a new login: 400, the new one works', async () => {
      const first = await loginForAttempt();
      const oldBody = rightBody(first);
      await sentSecondsAgo(61);
      const second = await loginForAttempt();

      expect((await confirm(oldBody)).statusCode).toBe(400);
      expect((await confirm(rightBody(second))).statusCode).toBe(204);
    });

    it('the account was blocked after the password: 401, the attempt closed as user_inactive', async () => {
      const attemptId = await loginForAttempt();
      await app.get(DataSource).query(`UPDATE users SET status = 'pending'`);

      const res = await confirm(rightBody(attemptId));

      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ code: 'invalid_credentials' });
      expect((await rows())[0].consumed_reason).toBe('user_inactive');
    });

    it('signing fails: 503 without cookies, the attempt stays open, the same code or link works', async () => {
      const attemptId = await loginForAttempt();
      jest.spyOn(app.get(JwtService), 'signAsync').mockRejectedValueOnce(new Error('kms down'));

      const failed = await confirm(rightBody(attemptId));

      expect(failed.statusCode).toBe(503);
      expect(failed.headers['set-cookie']).toBeUndefined();
      expect((await rows())[0].consumed_reason).toBeNull();
      expect((await confirm(rightBody(attemptId))).statusCode).toBe(204);
    });

    it('a body of the other method: 400, the try is not counted', async () => {
      const attemptId = await loginForAttempt();
      const other =
        method === ConfirmationMethod.Otp
          ? { token: `${attemptId}.${'A'.repeat(43)}` }
          : { attemptId, code: '004217' };

      expect((await confirm(other)).statusCode).toBe(400);
      expect((await rows())[0]).toMatchObject({ attempts: 0, consumed_reason: null });
    });

    it('an unknown attempt or a malformed token: 400', async () => {
      const unknown = '00000000-0000-4000-8000-000000000000';

      expect((await confirm(rightBodyFor(unknown))).statusCode).toBe(400);
      expect((await confirm({ token: 'not-a-uuid.' + 'A'.repeat(43) })).statusCode).toBe(400);
    });

    it('logs the confirmation without the code, token or email', async () => {
      const attemptId = await loginForAttempt();
      const spies = (['log', 'warn', 'error'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation(),
      );

      await confirm(rightBody(attemptId));

      const logged = JSON.stringify(spies.map((spy) => spy.mock.calls));
      expect(logged).toContain('"event":"login_challenge_confirmed"');
      expect(logged).toContain('"event":"login_succeeded"');
      expect(logged).not.toContain(secretFrom(mail));
      expect(logged).not.toContain(valid.email);
    });
  });

  describe('POST /auth/login/resend', () => {
    it('after the pause: 202, the same attempt, a new secret; the old one stops working', async () => {
      const attemptId = await loginForAttempt();
      const oldBody = rightBody(attemptId);
      const oldHash = (await rows())[0].secret_hash;
      await sentSecondsAgo(61);

      const res = await resend(attemptId);

      expect(res.statusCode).toBe(202);
      expect(res.json()).toMatchObject({ method, attemptId, resendAfterSeconds: 60 });
      expect(mail.sent).toHaveLength(2);
      expect((await rows())[0].secret_hash).not.toBe(oldHash);
      expect((await confirm(oldBody)).statusCode).toBe(400);
      expect((await confirm(rightBody(attemptId))).statusCode).toBe(204);
    });

    it('resets the wrong tries: attempts back to 0', async () => {
      const attemptId = await loginForAttempt();
      await confirm(wrongBody(attemptId));
      await sentSecondsAgo(61);

      await resend(attemptId);

      expect((await rows())[0].attempts).toBe(0);
    });

    it('less than 60 s after the letter: 429 with Retry-After, no letter', async () => {
      const attemptId = await loginForAttempt();

      const res = await resend(attemptId);

      expect(res.statusCode).toBe(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(55);
      expect(mail.sent).toHaveLength(1);
    });

    it('an expired attempt (10 min) may be resent', async () => {
      const attemptId = await loginForAttempt();
      await sentSecondsAgo(600);

      expect((await resend(attemptId)).statusCode).toBe(202);
      expect((await confirm(rightBody(attemptId))).statusCode).toBe(204);
    });

    it('a confirmed or replaced attempt: 400', async () => {
      const first = await loginForAttempt();
      await sentSecondsAgo(61);
      const second = await loginForAttempt();
      await confirm(rightBody(second));
      await app
        .get(DataSource)
        .query(`UPDATE login_challenges SET last_sent_at = now() - interval '61 seconds'`);

      expect((await resend(first)).statusCode).toBe(400);
      expect((await resend(second)).statusCode).toBe(400);
    });

    it('the account was blocked: the login 401, the attempt closed as user_inactive; then 400', async () => {
      const attemptId = await loginForAttempt();
      await sentSecondsAgo(61);
      await app.get(DataSource).query(`UPDATE users SET status = 'pending'`);

      const res = await resend(attemptId);

      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ code: 'invalid_credentials' });
      expect((await rows())[0].consumed_reason).toBe('user_inactive');
      expect(mail.sent).toHaveLength(1);
      expect((await resend(attemptId)).statusCode).toBe(400);
    });

    it('SMTP down: 503 with the attempt; the new code is saved, the pause holds', async () => {
      const attemptId = await loginForAttempt();
      const oldHash = (await rows())[0].secret_hash;
      await sentSecondsAgo(61);
      mail.failNext = true;

      const res = await resend(attemptId);

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ attemptId, retryAfterSeconds: 60 });
      expect((await rows())[0].secret_hash).not.toBe(oldHash);
      expect((await resend(attemptId)).statusCode).toBe(429);
    });

    it('unknown or malformed attemptId: 400', async () => {
      expect((await resend('00000000-0000-4000-8000-000000000000')).statusCode).toBe(400);
      expect((await resend('not-a-uuid')).statusCode).toBe(400);
    });
  });

  // inject() runs the handlers side by side, each on its own pool connection: the row locks decide.
  describe('concurrent requests', () => {
    const statuses = (responses: { statusCode: number }[]) =>
      responses.map((res) => res.statusCode).sort();
    /**
     * Opens `count` pool connections first: otherwise the first request takes the only idle one
     * and commits while the rest still connect, and a missing lock goes unnoticed.
     */
    const atOnce = async <T>(count: number, call: () => Promise<T>): Promise<T[]> => {
      const db = app.get(DataSource);
      await Promise.all(Array.from({ length: count }, () => db.query('SELECT pg_sleep(0.05)')));
      return Promise.all(Array.from({ length: count }, call));
    };

    it('5 logins at once: one attempt and one letter, the rest 429', async () => {
      const responses = await atOnce(5, () => login());

      expect(statuses(responses)).toEqual([202, 429, 429, 429, 429]);
      expect(await rows()).toHaveLength(1);
      expect(mail.sent).toHaveLength(1);
    });

    it('6 wrong tries at once: OTP counts exactly 5 and closes the attempt, a link counts none', async () => {
      const attemptId = await loginForAttempt();

      const responses = await atOnce(6, () => confirm(wrongBody(attemptId)));

      const [row] = await rows();
      if (method === ConfirmationMethod.Otp) {
        expect(statuses(responses)).toEqual([400, 400, 400, 400, 400, 429]);
        expect(row).toMatchObject({ attempts: 5, consumed_reason: 'attempts_exhausted' });
      } else {
        expect(statuses(responses)).toEqual([400, 400, 400, 400, 400, 400]);
        expect(row).toMatchObject({ attempts: 0, consumed_reason: null });
      }
    });

    it('the right code or link 5 times at once: one 204 with cookies, the rest 400', async () => {
      const body = rightBody(await loginForAttempt());

      const responses = await atOnce(5, () => confirm(body));

      expect(statuses(responses)).toEqual([204, 400, 400, 400, 400]);
      expect(responses.filter((res) => res.headers['set-cookie'])).toHaveLength(1);
      expect((await rows())[0].consumed_reason).toBe('confirmed');
    });

    it('5 resends at once: one new letter, the rest 429', async () => {
      const attemptId = await loginForAttempt();
      await sentSecondsAgo(61);

      const responses = await atOnce(5, () => resend(attemptId));

      expect(statuses(responses)).toEqual([202, 429, 429, 429, 429]);
      expect(mail.sent).toHaveLength(2);
    });
  });
});
