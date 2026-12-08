import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { MailService } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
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
  consumed_reason: string | null;
}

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
});
