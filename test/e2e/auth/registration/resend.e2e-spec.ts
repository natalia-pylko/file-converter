import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';

import { FakeMailService } from '../../../support/fake-mail.service';
import {
  confirmationRows,
  confirm,
  ConfirmationRequired,
  MutableRegistrationSettings,
  query,
  register,
  resend,
  startApp,
  userStatus,
} from './registration-test-kit';

/** register starts the cooldown: move it 61 s back so resend is allowed. */
const endCooldown = (app: NestFastifyApplication) =>
  query(app, `UPDATE email_confirmations SET last_sent_at = now() - interval '61 seconds'`);

describe('POST /auth/register/resend with a code (e2e)', () => {
  let app: NestFastifyApplication;
  let mail: FakeMailService;
  let settings: MutableRegistrationSettings;
  let attemptId: string;

  const confirmWith = (code: string) => confirm(app, { attemptId, code });

  // A fresh app per test: rate limit counters live in memory.
  beforeEach(async () => {
    ({ app, mail, settings } = await startApp(ConfirmationMethod.Otp));
    attemptId = (await register(app)).json<ConfirmationRequired>().attemptId;
  });

  afterEach(async () => {
    await app?.close();
  });

  it('202: the same attemptId, a new letter; the old code stops working, the new one works', async () => {
    const oldCode = mail.lastOtp();
    await endCooldown(app);

    const res = await resend(app);

    expect(res.statusCode).toBe(202);
    expect(res.json<ConfirmationRequired>()).toMatchObject({
      confirmationRequired: true,
      method: 'otp',
      attemptId,
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    expect(mail.sent).toHaveLength(2);
    const newCode = mail.lastOtp();
    // A new random code may by chance equal the old one (1 in 10^6): then skip this check.
    if (newCode !== oldCode) {
      expect((await confirmWith(oldCode)).statusCode).toBe(400);
    }
    expect((await confirmWith(newCode)).statusCode).toBe(200);
  });

  it('resets the attempt: 5 wrong codes → 429, after resend the new code → 200', async () => {
    const wrong = mail.lastOtp() === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await confirmWith(wrong);
    }
    expect((await confirmWith(mail.lastOtp())).statusCode).toBe(429);
    await endCooldown(app);

    expect((await resend(app)).statusCode).toBe(202);

    const [row] = await confirmationRows(app);
    expect(row.attempts).toBe(0);
    expect(new Date(row.expires_at).getTime()).toBeGreaterThan(Date.now() + 599_000);
    expect((await confirmWith(mail.lastOtp())).statusCode).toBe(200);
  });

  it('less than 60 s after the letter → 429 with Retry-After, no letter', async () => {
    const res = await resend(app);

    expect(res.statusCode).toBe(429);
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(55);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(mail.sent).toHaveLength(1);
  });

  it('the cooldown counts from the resend too: a second resend at once → 429', async () => {
    await endCooldown(app);
    expect((await resend(app)).statusCode).toBe(202);

    expect((await resend(app)).statusCode).toBe(429);
  });

  it('503 when the letter fails; resend right after works', async () => {
    await endCooldown(app);
    mail.failNext = true;

    expect((await resend(app)).statusCode).toBe(503);
    const [row] = await confirmationRows(app);
    expect(row.last_sent_at).toBeNull();

    expect((await resend(app)).statusCode).toBe(202);
  });

  it('a late failure of an older send does not reset a newer cooldown', async () => {
    const confirmations = app.get(EmailConfirmationsService);
    const [row] = await confirmationRows(app);
    const olderSentAt = new Date(new Date(row.last_sent_at!).getTime() - 61_000);

    await confirmations.resetCooldown(attemptId, olderSentAt);
    expect((await confirmationRows(app))[0].last_sent_at).not.toBeNull();

    // Its own sentAt matches the stored timestamptz exactly, so the cooldown is reset.
    await confirmations.resetCooldown(attemptId, new Date(row.last_sent_at!));
    expect((await confirmationRows(app))[0].last_sent_at).toBeNull();
  });

  it('finds the attempt by the email in another case and with spaces', async () => {
    await endCooldown(app);

    expect((await resend(app, '  USER@Example.com ')).statusCode).toBe(202);
  });

  it('an unknown email and an already active one get the same 400', async () => {
    const unknown = await resend(app, 'nobody@example.com');
    await confirmWith(mail.lastOtp());
    expect(await userStatus(app)).toBe('active');
    await endCooldown(app);

    const active = await resend(app);

    expect(unknown.statusCode).toBe(400);
    expect(active.statusCode).toBe(400);
    expect(active.json()).toEqual(unknown.json());
    expect(mail.sent).toHaveLength(1);
  });

  it('keeps the method of the attempt after the setting changed: a code, not a link', async () => {
    settings.method = ConfirmationMethod.MagicLink;
    await endCooldown(app);

    const res = await resend(app);

    expect(res.json<ConfirmationRequired>().method).toBe('otp');
    expect(mail.lastOtp()).toMatch(/^\d{6}$/);
  });

  it('an issued attempt can be resent and confirmed even after the flag is turned off', async () => {
    settings.confirmationEnabled = false;
    await endCooldown(app);

    const res = await resend(app);

    expect(res.statusCode).toBe(202);
    expect(res.json<ConfirmationRequired>().attemptId).toBe(attemptId);
    expect((await confirmWith(mail.lastOtp())).statusCode).toBe(200);
  });

  it('400 for a malformed email', async () => {
    expect((await resend(app, 'not-an-email')).statusCode).toBe(400);
  });

  it('rate limit per IP: the 6th request in a minute → 429 whatever the email', async () => {
    const responses: Awaited<ReturnType<typeof resend>>[] = [];
    for (let i = 0; i < 6; i++) {
      responses.push(await resend(app, `nobody${i}@example.com`));
    }

    expect(responses.map((r) => r.statusCode)).toEqual([400, 400, 400, 400, 400, 429]);
    // The throttler names its header after the limit, not plain Retry-After (see OpenAPI).
    expect(responses[5].headers['retry-after-resend']).toBeDefined();
    expect(responses[5].headers['retry-after']).toBeUndefined();
  });
});

describe('POST /auth/register/resend with a magic link (e2e)', () => {
  let app: NestFastifyApplication;
  let mail: FakeMailService;

  beforeEach(async () => {
    ({ app, mail } = await startApp(ConfirmationMethod.MagicLink));
    await register(app);
  });

  afterEach(async () => {
    await app?.close();
  });

  it('a new link: the old token → 400, the new one → 200', async () => {
    const oldToken = mail.lastToken();
    await endCooldown(app);

    expect((await resend(app)).statusCode).toBe(202);
    const newToken = mail.lastToken();

    expect(newToken).not.toBe(oldToken);
    expect((await confirm(app, { token: oldToken })).statusCode).toBe(400);
    expect((await confirm(app, { token: newToken })).statusCode).toBe(200);
  });
});
