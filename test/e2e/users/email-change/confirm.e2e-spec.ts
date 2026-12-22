import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { EmailChangeChallengesRepository } from '@/modules/users/email-change/challenge/email-change-challenges.repository';

import { Actor, insertTarget, PROFILE_KEYS, signIn, unknownId } from '../users-kit';
import {
  ageLetter,
  challengesOf,
  EDITOR,
  EmailChangeWorld,
  emailOf,
  postAs,
  startEmailChangeApp,
} from './email-change-kit';

describe('POST /users/:userId/email-change/confirm (e2e)', () => {
  let world: EmailChangeWorld;
  let app: NestFastifyApplication;
  let self: Actor;
  let challengeId: string;

  const begin = async (method: ConfirmationMethod) => {
    world = await startEmailChangeApp(method);
    app = world.app;
    self = await signIn(app, 'self@example.com', [EDITOR]);
    const started = await postAs(
      app,
      `/users/${self.id}/email-change`,
      { newEmail: 'new@example.com' },
      self,
    );
    challengeId = started.json<{ challengeId: string }>().challengeId;
  };
  const confirm = (payload: unknown, actor: Actor = self) =>
    postAs(app, `/users/${actor.id}/email-change/confirm`, payload, actor);
  const updatedAtOf = async (id: string): Promise<Date> => {
    const [row] = await app
      .get(DataSource)
      .query<{ updated_at: Date }[]>('SELECT updated_at FROM users WHERE id = $1', [id]);
    return row.updated_at;
  };
  const wrongCode = (code: string) => (code === '000000' ? '111111' : '000000');

  afterEach(async () => {
    jest.restoreAllMocks();
    await world.app.close();
    await world.photos.cleanup();
  });

  describe('OTP', () => {
    beforeEach(() => begin(ConfirmationMethod.Otp));

    it('200: the safe profile with the new email; updatedAt moves; challenge confirmed', async () => {
      const before = await updatedAtOf(self.id);

      const res = await confirm({ challengeId, code: world.mail.lastOtp() });

      expect(res.statusCode).toBe(200);
      expect(Object.keys(res.json<object>()).sort()).toEqual(PROFILE_KEYS);
      expect(res.json()).toMatchObject({ id: self.id, email: 'new@example.com' });
      expect(res.body).not.toContain('self@example.com');
      expect(await emailOf(app, self.id)).toBe('new@example.com');
      expect((await updatedAtOf(self.id)).getTime()).toBeGreaterThan(before.getTime());
      expect((await challengesOf(app, self.id))[0].consumed_reason).toBe('confirmed');
    });

    it('the same code again: 400 (the challenge is used up)', async () => {
      const code = world.mail.lastOtp();
      await confirm({ challengeId, code });

      const res = await confirm({ challengeId, code });

      expect(res.statusCode).toBe(400);
    });

    it('4 wrong codes: 400 each; the 5th wrong: 400 and closed; then the right one: 429', async () => {
      const code = world.mail.lastOtp();
      for (let i = 1; i <= 5; i++) {
        const res = await confirm({ challengeId, code: wrongCode(code) });
        expect(res.statusCode).toBe(400);
      }
      const [row] = await challengesOf(app, self.id);
      expect(row).toMatchObject({ attempts: 5, consumed_reason: 'attempts_exhausted' });

      const res = await confirm({ challengeId, code });

      expect(res.statusCode).toBe(429);
      expect(await emailOf(app, self.id)).toBe('self@example.com');
    });

    it('expired (10 minutes after the letter): 400, attempts not counted', async () => {
      await ageLetter(app, challengeId, 600);

      const res = await confirm({ challengeId, code: world.mail.lastOtp() });

      expect(res.statusCode).toBe(400);
      expect((await challengesOf(app, self.id))[0]).toMatchObject({
        attempts: 0,
        consumed_at: null,
      });
    });

    it('after resend the old code is 400 and the new one works', async () => {
      const oldCode = world.mail.lastOtp();
      await ageLetter(app, challengeId, 61);
      await postAs(app, `/users/${self.id}/email-change/resend`, { challengeId }, self);
      const newCode = world.mail.lastOtp();

      if (oldCode !== newCode) {
        expect((await confirm({ challengeId, code: oldCode })).statusCode).toBe(400);
      }
      expect((await confirm({ challengeId, code: newCode })).statusCode).toBe(200);
    });

    it('the address was taken after the start: 409, challenge closed as email_conflict, email kept', async () => {
      await insertTarget(app, 'new@example.com');

      const res = await confirm({ challengeId, code: world.mail.lastOtp() });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'email_change_closed' });
      // Committed although the UPDATE failed: only the savepoint was rolled back.
      expect((await challengesOf(app, self.id))[0].consumed_reason).toBe('email_conflict');
      expect(await emailOf(app, self.id)).toBe('self@example.com');
      expect((await confirm({ challengeId, code: world.mail.lastOtp() })).statusCode).toBe(409);
    });

    it('the whole transaction fails after the write: nothing is kept, the same code works again', async () => {
      const consume = jest
        .spyOn(app.get(EmailChangeChallengesRepository), 'consume')
        .mockRejectedValueOnce(new Error('commit-time failure (test)'));
      const code = world.mail.lastOtp();

      const failed = await confirm({ challengeId, code });

      expect(failed.statusCode).toBeGreaterThanOrEqual(500);
      expect(await emailOf(app, self.id)).toBe('self@example.com');
      expect((await challengesOf(app, self.id))[0]).toMatchObject({ consumed_at: null });
      consume.mockRestore();
      expect((await confirm({ challengeId, code })).statusCode).toBe(200);
    });

    it('someone else’s challenge: 400 like a missing one, their email stays', async () => {
      const other = await signIn(app, 'other@example.com', [EDITOR]);

      for (const id of [challengeId, unknownId()]) {
        const res = await confirm({ challengeId: id, code: world.mail.lastOtp() }, other);
        expect(res.statusCode).toBe(400);
      }
      expect(await emailOf(app, self.id)).toBe('self@example.com');
    });

    it('someone else’s userId: 403 ownership_denied', async () => {
      const other = await signIn(app, 'other@example.com', [EDITOR]);

      const res = await postAs(
        app,
        `/users/${self.id}/email-change/confirm`,
        { challengeId, code: world.mail.lastOtp() },
        other,
      );

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'ownership_denied' });
    });

    it.each([
      [
        'both variants',
        (code: string) => ({ challengeId, code, token: `${challengeId}.${'a'.repeat(43)}` }),
      ],
      [
        'token with challengeId',
        () => ({ challengeId, token: `${challengeId}.${'a'.repeat(43)}` }),
      ],
      ['neither', () => ({})],
      ['a 5-digit code', () => ({ challengeId, code: '12345' })],
      ['a numeric code', () => ({ challengeId, code: 123456 })],
    ])('%s: 400', async (_case, payload) => {
      const res = await confirm(payload(world.mail.lastOtp()));

      expect(res.statusCode).toBe(400);
      expect(await emailOf(app, self.id)).toBe('self@example.com');
    });

    it('a link token for an OTP challenge: 400 (another method)', async () => {
      const res = await confirm({ token: `${challengeId}.${'a'.repeat(43)}` });

      expect(res.statusCode).toBe(400);
      expect((await challengesOf(app, self.id))[0].attempts).toBe(0);
    });

    it('GET of the confirm URL changes nothing (only POST)', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/users/${self.id}/email-change/confirm`,
        cookies: self.cookies,
      });

      expect(res.statusCode).toBe(404);
      expect(await emailOf(app, self.id)).toBe('self@example.com');
    });

    it('without a session: 401, nothing changes', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/users/${self.id}/email-change/confirm`,
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ challengeId, code: world.mail.lastOtp() }),
      });

      expect(res.statusCode).toBe(401);
      expect(await emailOf(app, self.id)).toBe('self@example.com');
    });
  });

  describe('magic link', () => {
    beforeEach(() => begin(ConfirmationMethod.MagicLink));

    it('200 with the token from the letter’s fragment', async () => {
      const res = await confirm({ token: world.mail.lastLoginToken() });

      expect(res.statusCode).toBe(200);
      expect(await emailOf(app, self.id)).toBe('new@example.com');
    });

    it('a wrong secret: 400 without counting attempts', async () => {
      const res = await confirm({ token: `${challengeId}.${'b'.repeat(43)}` });

      expect(res.statusCode).toBe(400);
      expect((await challengesOf(app, self.id))[0]).toMatchObject({
        attempts: 0,
        consumed_at: null,
      });
    });
  });
});
