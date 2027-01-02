import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';

import { RedisUnavailableException } from '@/core/redis/redis-unavailable.exception';
import { LetterLimiter } from '@/modules/users/common/challenge/letter-limiter';
import { DeletionChallengesRepository } from '@/modules/users/deletion/challenge/deletion-challenges.repository';
import { UsersService } from '@/modules/users/users.service';

import { query } from '../../auth/registration/registration-test-kit';
import { Actor, PERMISSION_DENIED, READER, signIn, unknownId } from '../users-kit';
import {
  ageDeletionLetter,
  DELETER,
  deletionChallengesOf,
  postDeletion,
  SelfDeletionWorld,
  startSelfDeletionApp,
} from './self-deletion-kit';

describe('POST /users/:userId/deletion-challenge (e2e)', () => {
  let world: SelfDeletionWorld;
  let app: NestFastifyApplication;
  let self: Actor;

  const start = (id: string, actor?: Actor, payload?: unknown, headers?: Record<string, string>) =>
    postDeletion(app, `/users/${id}/deletion-challenge`, actor, payload, headers);

  beforeEach(async () => {
    world = await startSelfDeletionApp();
    app = world.app;
    self = await signIn(app, 'self@example.com', [DELETER]);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  it('202: a code goes to the current address; the answer has no email or secret; nothing is deleted', async () => {
    const res = await start(self.id, self);

    expect(res.statusCode).toBe(202);
    const body = res.json<Record<string, unknown>>();
    expect(body).toEqual({
      confirmationRequired: true,
      method: 'otp',
      challengeId: expect.any(String) as unknown,
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    expect(world.mail.lastLetter().to).toBe('self@example.com');
    expect(res.body).not.toContain('example.com');
    expect(res.body).not.toContain(world.mail.lastOtp());
    const [row] = await deletionChallengesOf(app, self.id);
    expect(row).toMatchObject({ id: body.challengeId, attempts: 0, consumed_at: null });
    expect(row.secret_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await query(app, 'SELECT status FROM users WHERE id = $1', [self.id])).toEqual([
      { status: 'active' },
    ]);
    expect(await query(app, 'SELECT 1 FROM deletion_jobs')).toEqual([]);
  });

  it('the log has no id, email or code', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((entry: unknown) => void logged.push(entry));
    }

    const { challengeId } = (await start(self.id, self)).json<{ challengeId: string }>();
    await start(self.id, self);

    // Only this module's events: the access log and the guard log the actor by their own rules.
    const events = logged.filter((entry) =>
      (entry as { event?: string }).event?.startsWith('users_self_deletion'),
    );
    expect(events).toHaveLength(2);
    for (const secret of [self.id, self.email, challengeId, world.mail.lastOtp()]) {
      expect(JSON.stringify(events)).not.toContain(secret);
    }
  });

  it('someone else’s id, even a missing one: 403 ownership_denied before any lookup, no letter', async () => {
    const other = await signIn(app, 'other@example.com', [DELETER]);
    const lookup = jest.spyOn(app.get(UsersService), 'findStatusByIdWithLock');

    for (const id of [other.id, unknownId()]) {
      const res = await start(id, self);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'ownership_denied' });
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(world.mail.sent).toHaveLength(0);
  });

  it('own id in upper case is still yourself', async () => {
    expect((await start(self.id.toUpperCase(), self)).statusCode).toBe(202);
  });

  it('without users@delete: 403 permission_denied', async () => {
    const reader = await signIn(app, 'reader@example.com', [READER]);

    const res = await start(reader.id, reader);

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(PERMISSION_DENIED);
  });

  it('without a session: 401; from an unknown origin: 403', async () => {
    expect((await start(self.id)).statusCode).toBe(401);

    const res = await start(self.id, self, undefined, { origin: 'https://evil.example' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
    expect(world.mail.sent).toHaveLength(0);
  });

  it('a body: 400, nothing created; an empty object is no body', async () => {
    const res = await start(self.id, self, { method: 'magic_link' });

    expect(res.statusCode).toBe(400);
    expect(await deletionChallengesOf(app, self.id)).toHaveLength(0);
    expect((await start(self.id, self, {})).statusCode).toBe(202);
  });

  it('again within 60 s: 429 with Retry-After; after the pause the old one is `replaced`', async () => {
    const { challengeId } = (await start(self.id, self)).json<{ challengeId: string }>();

    const early = await start(self.id, self);
    expect(early.statusCode).toBe(429);
    expect(Number(early.headers['retry-after'])).toBeGreaterThan(50);
    expect(world.mail.sent).toHaveLength(1);

    await ageDeletionLetter(app, challengeId, 61);
    expect((await start(self.id, self)).statusCode).toBe(202);
    const rows = await deletionChallengesOf(app, self.id);
    expect(rows.map((row) => row.consumed_reason)).toEqual(['replaced', null]);
  });

  it('the 6th letter in an hour: 429 too_many_deletion_letters', async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await start(self.id, self);
      expect(res.statusCode).toBe(202);
      await ageDeletionLetter(app, res.json<{ challengeId: string }>().challengeId, 61);
    }

    const res = await start(self.id, self);

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'too_many_deletion_letters' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(world.mail.sent).toHaveLength(5);
  });

  it('SMTP down: 503 with challengeId and retryAfterSeconds, the challenge is kept', async () => {
    world.mail.failNext = true;

    const res = await start(self.id, self);

    expect(res.statusCode).toBe(503);
    const body = res.json<{ challengeId: string }>();
    expect(body).toMatchObject({
      code: 'confirmation_email_not_sent',
      confirmationRequired: true,
      method: 'otp',
      retryAfterSeconds: expect.any(Number) as unknown,
    });
    expect(res.body).not.toContain('example.com');
    const [row] = await deletionChallengesOf(app, self.id);
    expect(row).toMatchObject({ id: body.challengeId, consumed_at: null });
  });

  it('Redis down: 503, no challenge and no letter', async () => {
    jest
      .spyOn(app.get(LetterLimiter), 'hit')
      .mockRejectedValue(new RedisUnavailableException(new Error('down')));

    expect((await start(self.id, self)).statusCode).toBe(503);

    expect(await deletionChallengesOf(app, self.id)).toHaveLength(0);
    expect(world.mail.sent).toHaveLength(0);
  });

  it('a failed write: 503, the old challenge stays open, no letter', async () => {
    const { challengeId } = (await start(self.id, self)).json<{ challengeId: string }>();
    await ageDeletionLetter(app, challengeId, 61);
    jest
      .spyOn(app.get(DeletionChallengesRepository), 'create')
      .mockRejectedValue(new Error('disk full'));

    expect((await start(self.id, self)).statusCode).toBe(503);

    const rows = await deletionChallengesOf(app, self.id);
    expect(rows).toEqual([expect.objectContaining({ id: challengeId, consumed_reason: null })]);
    expect(world.mail.sent).toHaveLength(1);
  });

  it('a failed COMMIT: 503, no challenge and no letter', async () => {
    const commit = jest
      .spyOn(PostgresQueryRunner.prototype, 'commitTransaction')
      .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

    expect((await start(self.id, self)).statusCode).toBe(503);

    expect(commit).toHaveBeenCalledTimes(1);
    expect(await deletionChallengesOf(app, self.id)).toHaveLength(0);
    expect(world.mail.sent).toHaveLength(0);
  });

  it('two parallel starts: exactly one open challenge', async () => {
    const results = await Promise.all([start(self.id, self), start(self.id, self)]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([202, 429]);
    const open = (await deletionChallengesOf(app, self.id)).filter((row) => !row.consumed_at);
    expect(open).toHaveLength(1);
  });
});
