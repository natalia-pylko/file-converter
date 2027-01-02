import { randomBytes } from 'node:crypto';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

import { FakeMailService } from '../../../support/fake-mail.service';
import {
  confirmationRows,
  confirm,
  ConfirmationRequired,
  MutableRegistrationSettings,
  query,
  register,
  startApp,
  userStatus,
  valid,
} from './registration-test-kit';

/** Another valid 6-digit code: always wrong for this attempt. */
const wrongCode = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('POST /auth/register/confirm with a code (e2e)', () => {
  let app: NestFastifyApplication;
  let mail: FakeMailService;
  let settings: MutableRegistrationSettings;
  let attemptId: string;
  let code: string;

  const confirmWith = (sent: string) => confirm(app, { attemptId, code: sent });

  // A fresh app per test: rate limit counters live in memory.
  beforeEach(async () => {
    ({ app, mail, settings } = await startApp(ConfirmationMethod.Otp));
    attemptId = (await register(app)).json<ConfirmationRequired>().attemptId;
    code = mail.lastOtp();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('200: the right code activates the user; the body is id, email, status', async () => {
    const res = await confirmWith(code);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: expect.any(String) as unknown,
      email: valid.email,
      status: 'active',
    });
    expect(await userStatus(app)).toBe('active');
    const [row] = await confirmationRows(app);
    expect(row.used_at).not.toBeNull();
  });

  it('400 for a wrong code; the failure is counted', async () => {
    const res = await confirmWith(wrongCode(code));

    expect(res.statusCode).toBe(400);
    expect(await userStatus(app)).toBe('pending');
    const [row] = await confirmationRows(app);
    expect(row.attempts).toBe(1);
  });

  it('the 5th entry may still be right: 4 wrong, then the right one → 200', async () => {
    for (let i = 0; i < 4; i++) {
      expect((await confirmWith(wrongCode(code))).statusCode).toBe(400);
    }

    expect((await confirmWith(code)).statusCode).toBe(200);
  });

  it('5 wrong → each 400; after that even the right code → 429', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await confirmWith(wrongCode(code))).statusCode).toBe(400);
    }

    const res = await confirmWith(code);

    expect(res.statusCode).toBe(429);
    expect(await userStatus(app)).toBe('pending');
  });

  it('10 parallel wrong codes → exactly 5×400 and 5×429 (the row lock serializes them)', async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => confirmWith(wrongCode(code))),
    );

    const statuses = responses.map((r) => r.statusCode).sort();
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429, 429, 429, 429, 429]);
    const [row] = await confirmationRows(app);
    expect(row.attempts).toBe(5);
  });

  it('400 for an expired attempt, and the counter does not grow', async () => {
    await query(app, `UPDATE email_confirmations SET expires_at = now() - interval '1 second'`);

    const res = await confirmWith(code);

    expect(res.statusCode).toBe(400);
    const [row] = await confirmationRows(app);
    expect(row.attempts).toBe(0);
  });

  it('400 when the attempt was already used (a second confirm with the same code)', async () => {
    expect((await confirmWith(code)).statusCode).toBe(200);

    expect((await confirmWith(code)).statusCode).toBe(400);
  });

  it('400 when the user was blocked meanwhile: not activated, no role, the attempt is used', async () => {
    await query(app, `UPDATE users SET status = 'blocked'`);

    const res = await confirmWith(code);

    expect(res.statusCode).toBe(400);
    // The status of the account is not revealed: the same words as for a used code.
    const again = await confirmWith(code);
    expect(res.json<{ message: string }>().message).toBe(again.json<{ message: string }>().message);
    expect(await userStatus(app)).toBe('blocked');
    expect(await query(app, 'SELECT * FROM user_roles')).toEqual([]);
    const [row] = await confirmationRows(app);
    expect(row.used_at).not.toBeNull();
  });

  it('400 for an unknown attemptId', async () => {
    const res = await confirm(app, { attemptId: '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70', code });

    expect(res.statusCode).toBe(400);
  });

  it.each([
    ['token together with a code', () => ({ attemptId, code, token: 'x'.repeat(43) })],
    ['a 5-digit code', () => ({ attemptId, code: '12345' })],
    ['a numeric code', () => ({ attemptId, code: 123456 })],
    ['no attemptId', () => ({ code: '123456' })],
  ])('400 for a malformed body: %s', async (_case, body) => {
    const res = await confirm(app, body());

    expect(res.statusCode).toBe(400);
    expect(await userStatus(app)).toBe('pending');
  });

  it('an issued attempt can be confirmed even after the flag is turned off', async () => {
    settings.confirmationEnabled = false;

    expect((await confirmWith(code)).statusCode).toBe(200);
  });
});

describe('POST /auth/register/confirm with a magic link (e2e)', () => {
  let app: NestFastifyApplication;
  let mail: FakeMailService;
  let token: string;

  beforeEach(async () => {
    ({ app, mail } = await startApp(ConfirmationMethod.MagicLink));
    await register(app);
    token = mail.lastToken();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('200: the token from the link activates the user', async () => {
    const res = await confirm(app, { token });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ email: valid.email, status: 'active' });
    expect(await userStatus(app)).toBe('active');
  });

  it('the token works once: the second confirm → 400', async () => {
    expect((await confirm(app, { token })).statusCode).toBe(200);

    expect((await confirm(app, { token })).statusCode).toBe(400);
  });

  it('400 for an unknown token', async () => {
    const res = await confirm(app, { token: randomBytes(32).toString('base64url') });

    expect(res.statusCode).toBe(400);
    expect(await userStatus(app)).toBe('pending');
  });

  it('400 for a code sent to a magic-link attempt (the attempt keeps its method)', async () => {
    const [row] = await confirmationRows(app);

    const res = await confirm(app, { attemptId: row.id, code: '123456' });

    expect(res.statusCode).toBe(400);
    expect(await userStatus(app)).toBe('pending');
  });
});
