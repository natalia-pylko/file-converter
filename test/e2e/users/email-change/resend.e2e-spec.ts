import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { Actor, setStatus, signIn, unknownId } from '../users-kit';
import {
  ageLetter,
  challengesOf,
  EDITOR,
  EmailChangeWorld,
  postAs,
  startEmailChangeApp,
} from './email-change-kit';

describe('POST /users/:userId/email-change/resend (e2e)', () => {
  let world: EmailChangeWorld;
  let app: NestFastifyApplication;
  let self: Actor;
  let challengeId: string;

  const resend = (id: string, payload: unknown, actor: Actor = self) =>
    postAs(app, `/users/${id}/email-change/resend`, payload, actor);
  const close = (reason: string) =>
    app
      .get(DataSource)
      .query(
        `UPDATE email_change_challenges SET consumed_at = now(), consumed_reason = $2 WHERE id = $1`,
        [challengeId, reason],
      );

  beforeEach(async () => {
    world = await startEmailChangeApp();
    app = world.app;
    self = await signIn(app, 'self@example.com', [EDITOR]);
    const started = await postAs(
      app,
      `/users/${self.id}/email-change`,
      { newEmail: 'new@example.com' },
      self,
    );
    challengeId = started.json<{ challengeId: string }>().challengeId;
  });

  afterEach(async () => {
    await world.app.close();
    await world.photos.cleanup();
  });

  it('after the pause: 202, a new secret hash and letter to the same address; attempts back to 0', async () => {
    const [before] = await challengesOf(app, self.id);
    await app
      .get(DataSource)
      .query('UPDATE email_change_challenges SET attempts = 3 WHERE id = $1', [challengeId]);
    await ageLetter(app, challengeId, 61);

    const res = await resend(self.id, { challengeId });

    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ challengeId, method: 'otp' });
    expect(world.mail.sent).toHaveLength(2);
    expect(world.mail.lastLetter().to).toBe('new@example.com');
    const [after] = await challengesOf(app, self.id);
    expect(after.attempts).toBe(0);
    expect(after.secret_hash).not.toBe(before.secret_hash);
    expect(after.last_sent_at.getTime()).toBeGreaterThan(before.last_sent_at.getTime());
  });

  it('within 60 s: 429 with Retry-After, no letter, the secret stays', async () => {
    const [before] = await challengesOf(app, self.id);

    const res = await resend(self.id, { challengeId });

    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(55);
    expect(world.mail.sent).toHaveLength(1);
    expect((await challengesOf(app, self.id))[0].secret_hash).toBe(before.secret_hash);
  });

  it('shares the 5 letters per hour with start', async () => {
    for (let i = 0; i < 4; i++) {
      await ageLetter(app, challengeId, 61);
      expect((await resend(self.id, { challengeId })).statusCode).toBe(202);
    }
    await ageLetter(app, challengeId, 61);

    const res = await resend(self.id, { challengeId });

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'too_many_email_change_letters' });
  });

  it.each([
    ['replaced', 400],
    ['confirmed', 400],
    ['user_inactive', 400],
    ['attempts_exhausted', 429],
    ['admin_override', 409],
    ['email_conflict', 409],
  ])('a challenge closed as %s: %i, no letter', async (reason, status) => {
    await close(reason);
    await ageLetter(app, challengeId, 61);

    const res = await resend(self.id, { challengeId });

    expect(res.statusCode).toBe(status);
    expect(world.mail.sent).toHaveLength(1);
  });

  it('the address was taken since the start: 409, closed as email_conflict, no letter to it', async () => {
    await signIn(app, 'new@example.com');
    const lettersBefore = world.mail.sent.length;
    await ageLetter(app, challengeId, 61);

    const res = await resend(self.id, { challengeId });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'email_change_closed' });
    expect(world.mail.sent).toHaveLength(lettersBefore);
    expect((await challengesOf(app, self.id))[0].consumed_reason).toBe('email_conflict');
  });

  it('someone else’s or an unknown challenge: 400 like a missing one', async () => {
    const other = await signIn(app, 'other@example.com', [EDITOR]);

    for (const id of [challengeId, unknownId()]) {
      const res = await resend(other.id, { challengeId: id }, other);
      expect(res.statusCode).toBe(400);
    }
  });

  it('someone else’s userId: 403 ownership_denied', async () => {
    const other = await signIn(app, 'other@example.com', [EDITOR]);

    const res = await resend(self.id, { challengeId }, other);

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'ownership_denied' });
  });

  it.each([
    ['a malformed challengeId', { challengeId: 'nope' }],
    ['an extra field', { challengeId: unknownId(), newEmail: 'x@example.com' }],
  ])('%s: 400', async (_case, payload) => {
    expect((await resend(self.id, payload)).statusCode).toBe(400);
  });

  it('blocked user: the session ends (401) before any change', async () => {
    await setStatus(app, self.id, 'blocked');
    await ageLetter(app, challengeId, 61);

    const res = await resend(self.id, { challengeId });

    expect(res.statusCode).toBe(401);
    expect(world.mail.sent).toHaveLength(1);
  });
});
