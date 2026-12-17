import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';

import { FakeMailService } from '../../../support/fake-mail.service';
import {
  confirmationRows,
  ConfirmationRequired,
  register,
  startApp,
  userStatus,
  valid,
} from './registration-test-kit';

describe.each([
  [ConfirmationMethod.Otp, (mail: FakeMailService) => mail.lastOtp()],
  [ConfirmationMethod.MagicLink, (mail: FakeMailService) => mail.lastToken()],
])('POST /auth/register with confirmation on: %s (e2e)', (method, secretFrom) => {
  let app: NestFastifyApplication;
  let mail: FakeMailService;

  // A fresh app per test: rate limit counters live in memory.
  beforeEach(async () => {
    ({ app, mail } = await startApp(method));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('202: confirmation required, attemptId = the stored attempt, nothing else', async () => {
    const res = await register(app);

    expect(res.statusCode).toBe(202);
    const body = res.json<ConfirmationRequired>();
    expect(Object.keys(body).sort()).toEqual([
      'attemptId',
      'confirmationRequired',
      'expiresInSeconds',
      'method',
      'resendAfterSeconds',
    ]);
    expect(body).toMatchObject({
      confirmationRequired: true,
      method,
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    const [row] = await confirmationRows(app);
    expect(body.attemptId).toBe(row.id);
  });

  it('the user is pending, the attempt is fresh and its cooldown is started', async () => {
    const before = Date.now();
    await register(app);

    expect(await userStatus(app)).toBe('pending');
    const [row] = await confirmationRows(app);
    expect(row).toMatchObject({ method, attempts: 0, used_at: null });
    expect(row.last_sent_at).not.toBeNull();
    const ttl = new Date(row.expires_at).getTime() - before;
    expect(ttl).toBeGreaterThan(599_000);
    expect(ttl).toBeLessThanOrEqual(601_000);
  });

  it('the secret is only in the letter: not in the response, not in the DB', async () => {
    const res = await register(app);

    expect(mail.sent).toHaveLength(1);
    expect(mail.lastLetter().to).toBe(valid.email);
    const secret = secretFrom(mail);
    expect(res.body).not.toContain(secret);
    const [row] = await confirmationRows(app);
    expect(row.secret_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.secret_hash).not.toContain(secret);
  });

  it('logs the sent letter without the secret or the email', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');

    await register(app);

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ method, attemptId: expect.anything() as unknown }),
    );
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain(secretFrom(mail));
    expect(logged).not.toContain(valid.email);
  });

  it('409 for a second registration of a pending email, no second letter', async () => {
    await register(app);
    const res = await register(app);

    expect(res.statusCode).toBe(409);
    expect(mail.sent).toHaveLength(1);
  });

  it('503 when the letter fails: the user and the attempt stay, resend is free at once', async () => {
    mail.failNext = true;

    const res = await register(app);

    expect(res.statusCode).toBe(503);
    expect(JSON.stringify(res.json())).not.toContain(valid.email);
    expect(await userStatus(app)).toBe('pending');
    const rows = await confirmationRows(app);
    expect(rows).toHaveLength(1);
    expect(rows[0].last_sent_at).toBeNull();
    // A new letter comes only through resend (step 6): register says the email is taken.
    expect((await register(app)).statusCode).toBe(409);
  });
});

describe('POST /auth/register: user and attempt are created atomically (e2e)', () => {
  let app: NestFastifyApplication;

  beforeEach(async () => {
    ({ app } = await startApp(ConfirmationMethod.Otp));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('no pending user is left behind when the attempt cannot be saved', async () => {
    // @Transactional is on a method called via `this.`: this proves the wrapper still applies.
    jest
      .spyOn(app.get(EmailConfirmationsService), 'create')
      .mockRejectedValue(new Error('insert failed'));
    jest.spyOn(Logger.prototype, 'error').mockImplementation();

    const res = await register(app);

    expect(res.statusCode).toBe(500);
    expect(await userStatus(app)).toBeUndefined();
  });
});
