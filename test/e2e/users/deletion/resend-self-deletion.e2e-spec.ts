import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';

import { DeletionSecretService } from '@/modules/users/deletion/self/deletion-secret.service';

import { query } from '../../auth/registration/registration-test-kit';
import { Actor, signIn, unknownId } from '../users-kit';
import { untilWaiting } from './deletion-kit';
import {
  ageDeletionLetter,
  DELETER,
  deletionChallengesOf,
  postDeletion,
  SelfDeletionWorld,
  startSelfDeletionApp,
} from './self-deletion-kit';

describe('POST /users/:userId/deletion-challenge/resend (e2e)', () => {
  let world: SelfDeletionWorld;
  let app: NestFastifyApplication;
  let self: Actor;
  let challengeId: string;

  const start = async (actor: Actor) =>
    (await postDeletion(app, `/users/${actor.id}/deletion-challenge`, actor)).json<{
      challengeId: string;
    }>().challengeId;
  const resend = (
    payload: unknown = { challengeId },
    id = self.id,
    actor: Actor | undefined = self,
  ) => postDeletion(app, `/users/${id}/deletion-challenge/resend`, actor, payload);
  const matches = (code: string, hash: string) =>
    app.get(DeletionSecretService).matches(code, hash);

  beforeEach(async () => {
    world = await startSelfDeletionApp();
    app = world.app;
    self = await signIn(app, 'self@example.com', [DELETER]);
    challengeId = await start(self);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  it('202: same challenge, a new code to the current address, attempts back to 0, the old code is dead', async () => {
    const oldCode = world.mail.lastOtp();
    await ageDeletionLetter(app, challengeId, 61);
    await query(app, 'UPDATE deletion_challenges SET attempts = 3 WHERE id = $1', [challengeId]);
    // Straight in the table: a real email change closes the challenge.
    await query(app, `UPDATE users SET email = 'moved@example.com' WHERE id = $1`, [self.id]);

    const res = await resend();

    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ challengeId, method: 'otp', expiresInSeconds: 600 });
    expect(world.mail.lastLetter().to).toBe('moved@example.com');
    const [row] = await deletionChallengesOf(app, self.id);
    expect(row).toMatchObject({ id: challengeId, attempts: 0, consumed_at: null });
    expect(Date.now() - row.last_sent_at.getTime()).toBeLessThan(30_000);
    expect(matches(world.mail.lastOtp(), row.secret_hash)).toBe(true);
    // 1 of a million: the new code may be equal to the old one.
    if (oldCode !== world.mail.lastOtp()) {
      expect(matches(oldCode, row.secret_hash)).toBe(false);
    }
  });

  it('within 60 s: 429 with Retry-After, the code is not replaced', async () => {
    const res = await resend();

    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(50);
    const [row] = await deletionChallengesOf(app, self.id);
    expect(matches(world.mail.lastOtp(), row.secret_hash)).toBe(true);
  });

  it('someone else’s and an unknown challenge look the same: 400', async () => {
    const other = await signIn(app, 'other@example.com', [DELETER]);
    const foreign = await start(other);
    await ageDeletionLetter(app, foreign, 61);

    const [a, b] = [
      await resend({ challengeId: foreign }),
      await resend({ challengeId: unknownId() }),
    ];

    expect([a.statusCode, b.statusCode]).toEqual([400, 400]);
    expect(a.json()).toEqual(b.json());
    expect(world.mail.sent).toHaveLength(2);
  });

  it.each([
    ['replaced', 400],
    ['confirmed', 400],
    ['user_inactive', 400],
    ['email_changed', 400],
    ['attempts_exhausted', 429],
    ['job_exists', 409],
  ])('closed as %s: %i, no letter', async (reason, status) => {
    await ageDeletionLetter(app, challengeId, 61);
    await query(
      app,
      'UPDATE deletion_challenges SET consumed_at = now(), consumed_reason = $2 WHERE id = $1',
      [challengeId, reason],
    );

    expect((await resend()).statusCode).toBe(status);

    expect(world.mail.sent).toHaveLength(1);
  });

  it('start and resend share 5 letters an hour', async () => {
    for (let i = 2; i <= 5; i++) {
      await ageDeletionLetter(app, challengeId, 61);
      expect((await resend()).statusCode).toBe(202);
    }
    await ageDeletionLetter(app, challengeId, 61);

    const res = await resend();

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'too_many_deletion_letters' });
    expect(world.mail.sent).toHaveLength(5);
  });

  it('SMTP down: 503 with the challenge, the new secret stays', async () => {
    await ageDeletionLetter(app, challengeId, 61);
    const [before] = await deletionChallengesOf(app, self.id);
    world.mail.failNext = true;

    const res = await resend();

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'confirmation_email_not_sent', challengeId });
    const [row] = await deletionChallengesOf(app, self.id);
    expect(row.secret_hash).not.toBe(before.secret_hash);
    expect(row.consumed_at).toBeNull();
  });

  it('a failed COMMIT: 503, the old code stays, no letter', async () => {
    await ageDeletionLetter(app, challengeId, 61);
    const before = await deletionChallengesOf(app, self.id);
    jest
      .spyOn(PostgresQueryRunner.prototype, 'commitTransaction')
      .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

    expect((await resend()).statusCode).toBe(503);

    expect(await deletionChallengesOf(app, self.id)).toEqual(before);
    expect(world.mail.sent).toHaveLength(1);
  });

  it('two parallel resends: one new letter, 202 and 429', async () => {
    await ageDeletionLetter(app, challengeId, 61);

    const results = await Promise.all([resend(), resend()]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([202, 429]);
    expect(world.mail.sent).toHaveLength(2);
  });

  it('blocked while the resend waits for the user row: 401, and the closed challenge is committed', async () => {
    await ageDeletionLetter(app, challengeId, 61);
    const holder = app.get(DataSource).createQueryRunner();
    await holder.connect();
    await holder.startTransaction();
    try {
      await holder.query(`UPDATE users SET status = 'blocked' WHERE id = $1`, [self.id]);
      const running = resend();
      // light-my-request sends on the first then().
      const sent = Promise.resolve(running);
      await untilWaiting(app, 1);
      await holder.commitTransaction();
      expect((await sent).statusCode).toBe(401);
    } finally {
      await holder.release();
    }

    expect((await deletionChallengesOf(app, self.id))[0].consumed_reason).toBe('user_inactive');
    expect(world.mail.sent).toHaveLength(1);
  });

  it('access: no session → 401, someone else’s id → 403, extra field or bad id → 400', async () => {
    const other = await signIn(app, 'other@example.com', [DELETER]);

    const anonymous = await postDeletion(
      app,
      `/users/${self.id}/deletion-challenge/resend`,
      undefined,
      { challengeId },
    );
    expect(anonymous.statusCode).toBe(401);
    expect((await resend({ challengeId }, self.id, other)).statusCode).toBe(403);
    expect((await resend({ challengeId, method: 'otp' })).statusCode).toBe(400);
    expect((await resend({ challengeId: 'x' })).statusCode).toBe(400);
  });
});
