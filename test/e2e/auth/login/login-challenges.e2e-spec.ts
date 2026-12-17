import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { runInTransaction } from 'typeorm-transactional';

import { isUniqueViolation } from '@/core/database/postgres-errors';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { LoginChallengeConsumedReason } from '@/modules/auth/login/confirmation/challenge/login-challenge-consumed-reason.enum';
import { LOGIN_CHALLENGES_OPEN_UNIQUE } from '@/modules/auth/login/confirmation/challenge/login-challenge.entity';
import { LoginChallengesRepository } from '@/modules/auth/login/confirmation/challenge/login-challenges.repository';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';

const PG_CHECK_VIOLATION = '23514';
const HASH = 'a'.repeat(64);
const SENT_AT = new Date('2026-12-07T12:00:00Z');

describe('login_challenges table (e2e)', () => {
  let app: NestFastifyApplication;
  let challenges: LoginChallengesRepository;
  let db: DataSource;
  let userId: string;

  const create = (now = SENT_AT) => challenges.create(userId, ConfirmationMethod.Otp, HASH, now);
  const rowsOf = (id: string) =>
    db.query<{ consumed_reason: string | null }[]>(
      'SELECT consumed_reason FROM login_challenges WHERE user_id = $1',
      [id],
    );

  beforeAll(async () => {
    app = await createTestApp();
    challenges = app.get(LoginChallengesRepository);
    db = app.get(DataSource);
  });

  beforeEach(async () => {
    await truncateTables(app, 'users');
    const user = await app.get(UsersService).create({
      email: 'user@example.com',
      passwordHash: 'not-a-real-hash',
      status: UserStatus.Active,
    });
    userId = user.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('creates an open attempt: no attempts, pause started, found by user and by id', async () => {
    const created = await create();

    expect(created).toMatchObject({ attempts: 0, consumedAt: null, consumedReason: null });
    expect(created.lastSentAt).toEqual(SENT_AT);
    expect((await challenges.findOpenByUserId(userId))?.id).toBe(created.id);
    expect(await challenges.findUserId(created.id)).toBe(userId);
  });

  it('findUserId: an unknown attempt gives null', async () => {
    expect(await challenges.findUserId('6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70')).toBeNull();
  });

  it('a second open attempt for the same user violates the partial UNIQUE index', async () => {
    await create();

    const error = await create().catch((caught: unknown) => caught);

    expect(isUniqueViolation(error, LOGIN_CHALLENGES_OPEN_UNIQUE)).toBe(true);
  });

  it('after consume a new attempt can start; consumed ones stay as history', async () => {
    const first = await create();
    await challenges.consume(first.id, LoginChallengeConsumedReason.Replaced, SENT_AT);

    expect(await challenges.findOpenByUserId(userId)).toBeNull();
    const second = await create();

    expect((await challenges.findOpenByUserId(userId))?.id).toBe(second.id);
    expect((await rowsOf(userId)).map((row) => row.consumed_reason).sort()).toEqual([
      null,
      'replaced',
    ]);
  });

  it('CHECK: consumed_at and consumed_reason are set together or not at all', async () => {
    const { id } = await create();

    const error = await db
      .query<unknown>('UPDATE login_challenges SET consumed_at = now() WHERE id = $1', [id])
      .catch((caught: { driverError?: { code?: string } }) => caught);

    expect(error).toMatchObject({ driverError: { code: PG_CHECK_VIOLATION } });
  });

  it('incrementAttempts counts; replaceSecret sets a new hash and pause and resets attempts', async () => {
    const { id } = await create();
    await challenges.incrementAttempts(id);
    await challenges.incrementAttempts(id);
    expect((await challenges.findOpenByUserId(userId))?.attempts).toBe(2);

    const later = new Date(SENT_AT.getTime() + 90_000);
    await challenges.replaceSecret(id, 'b'.repeat(64), later);

    expect(await challenges.findOpenByUserId(userId)).toMatchObject({
      id,
      secretHash: 'b'.repeat(64),
      lastSentAt: later,
      attempts: 0,
    });
  });

  it('the locking reads work inside a transaction and refuse to run outside one', async () => {
    const { id } = await create();

    await runInTransaction(async () => {
      expect((await challenges.findByIdWithLock(id))?.id).toBe(id);
      expect((await challenges.findOpenByUserIdWithLock(userId))?.id).toBe(id);
      expect((await app.get(UsersService).findStatusByIdWithLock(userId))?.status).toBe(
        UserStatus.Active,
      );
    });
    await expect(challenges.findByIdWithLock(id)).rejects.toThrow(/transaction/i);
  });

  it('deleting the user deletes their attempts (ON DELETE CASCADE)', async () => {
    await create();

    await db.query('DELETE FROM users WHERE id = $1', [userId]);

    expect(await rowsOf(userId)).toHaveLength(0);
  });
});
