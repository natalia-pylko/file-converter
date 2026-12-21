import { randomBytes } from 'node:crypto';

import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { AccountChallenges } from '@/modules/auth/account-challenges';
import { LoginChallengesRepository } from '@/modules/auth/login/confirmation/challenge/login-challenges.repository';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';
import { UserAccessRevoker } from '@/modules/rbac/policy/user-access.revoker';
import { RbacAudit } from '@/modules/rbac/rbac-audit';
import { UserDeletionService } from '@/modules/users/deletion/user-deletion.service';
import { DeletionJobsRepository } from '@/modules/users/deletion/job/deletion-jobs.repository';
import { EmailChangeChallengeRevoker } from '@/modules/users/email-change/challenge/email-change-challenge.revoker';
import { EmailChangeChallengesRepository } from '@/modules/users/email-change/challenge/email-change-challenges.repository';

import { FakeMailService } from '../../../support/fake-mail.service';
import {
  ConfirmationRequired,
  confirm,
  MutableRegistrationSettings,
  query,
  register,
  startApp,
  valid,
} from '../../auth/registration/registration-test-kit';
import {
  assignRole,
  grant,
  insertUser,
  readVersion,
  resetRbac,
  roleNamesOf,
} from '../../rbac/rbac-test-kit';
import { signIn } from '../users-kit';

interface JobRow {
  id: string;
  user_id: string;
  status: string;
  attempts: number;
  tombstone_email: string;
  next_attempt_at: Date | null;
  last_error_code: string | null;
}

const newKey = (): string => randomBytes(16).toString('hex');

describe('Accepting a user deletion (e2e, service)', () => {
  let app: NestFastifyApplication;
  let mail: FakeMailService;
  let settings: MutableRegistrationSettings;
  let deletion: UserDeletionService;
  let adminId: string;

  beforeEach(async () => {
    ({ app, mail, settings } = await startApp(ConfirmationMethod.Otp));
    // TRUNCATE users CASCADE in startApp also empties deletion_jobs.
    await resetRbac(app);
    await grant(app, 'user', 'users', ['read']);
    await grant(app, 'admin', 'rbac', 'all');
    deletion = app.get(UserDeletionService);
    adminId = await insertUser(app, 'admin@example.com', 'active');
    await assignRole(app, adminId, 'admin');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  const jobs = () => query<JobRow>(app, 'SELECT * FROM deletion_jobs ORDER BY created_at');
  const statusOf = async (id: string) =>
    (await query<{ status: string }>(app, 'SELECT status FROM users WHERE id = $1', [id]))[0]
      .status;

  const target = async (status: 'pending' | 'active' | 'blocked' = 'active') => {
    const id = await insertUser(app, `${newKey()}@example.com`, status);
    await assignRole(app, id, 'user');
    return id;
  };

  const openAttempts = async (userId: string) => {
    const [row] = await query<{ registration: string; login: string; email: string }>(
      app,
      `SELECT
         (SELECT count(*) FROM email_confirmations WHERE user_id = $1 AND used_at IS NULL) AS registration,
         (SELECT count(*) FROM login_challenges WHERE user_id = $1 AND consumed_at IS NULL) AS login,
         (SELECT count(*) FROM email_change_challenges WHERE user_id = $1 AND consumed_at IS NULL) AS email`,
      [userId],
    );
    return [Number(row.registration), Number(row.login), Number(row.email)];
  };

  const startAttempts = async (userId: string) => {
    const now = new Date();
    const hash = 'a'.repeat(64);
    await app.get(EmailConfirmationsService).create(userId, ConfirmationMethod.Otp, hash, now);
    await app.get(LoginChallengesRepository).create(userId, ConfirmationMethod.Otp, hash, now);
    await app
      .get(EmailChangeChallengesRepository)
      .create(userId, `${newKey()}@example.com`, ConfirmationMethod.Otp, hash, now);
  };

  /** What a rejected or rolled back deletion must leave as it was. */
  const snapshot = async (userId: string) => ({
    status: await statusOf(userId),
    roles: await roleNamesOf(app, userId),
    version: await readVersion(app),
    attempts: await openAttempts(userId),
    jobs: await jobs(),
  });

  it.each(['pending', 'active', 'blocked'] as const)(
    '%s → queued job, deleting, no roles, version + 1, every attempt closed',
    async (status) => {
      const id = await target(status);
      await startAttempts(id);
      const version = await readVersion(app);
      const changed = jest.spyOn(app.get(RbacAudit), 'versionChanged');
      const key = newKey();

      expect(await deletion.acceptByAdmin(id, key)).toEqual({ jobId: key, status: 'queued' });

      expect(await statusOf(id)).toBe('deleting');
      expect(await roleNamesOf(app, id)).toEqual([]);
      expect(await readVersion(app)).toBe(version + 1);
      expect(changed.mock.calls).toEqual([[version + 1, 'user_deletion']]);
      expect(await openAttempts(id)).toEqual([0, 0, 0]);
      const [job] = await jobs();
      expect(job).toMatchObject({ id: key, user_id: id, status: 'queued', attempts: 0 });
      expect(job.next_attempt_at).not.toBeNull();
      expect(job.tombstone_email).toMatch(/^deleted\.[0-9a-f]{32}@example\.invalid$/);
    },
  );

  it('a repeat (same or new key) returns the same job and keeps the version', async () => {
    const id = await target();
    const key = newKey();
    await deletion.acceptByAdmin(id, key);
    const version = await readVersion(app);
    const before = await jobs();

    expect(await deletion.acceptByAdmin(id, key)).toEqual({ jobId: key, status: 'queued' });
    expect(await deletion.acceptByAdmin(id, newKey())).toEqual({ jobId: key, status: 'queued' });

    expect(await readVersion(app)).toBe(version);
    expect(await jobs()).toEqual(before);
  });

  it('a failed job goes back to the queue with the same tombstone', async () => {
    const id = await target();
    const key = newKey();
    await deletion.acceptByAdmin(id, key);
    const [{ tombstone_email: tombstone }] = await jobs();
    await query(
      app,
      `UPDATE deletion_jobs SET status = 'failed', attempts = 5, next_attempt_at = NULL,
       last_error_code = 'storage_unavailable'`,
    );

    expect(await deletion.acceptByAdmin(id, newKey())).toEqual({ jobId: key, status: 'queued' });

    const [job] = await jobs();
    expect(job).toMatchObject({
      status: 'queued',
      attempts: 0,
      last_error_code: null,
      tombstone_email: tombstone,
    });
    expect(job.next_attempt_at).not.toBeNull();
  });

  it('a key of another target → 409, the second target is untouched', async () => {
    const [first, second] = [await target(), await target()];
    const key = newKey();
    await deletion.acceptByAdmin(first, key);
    const before = await snapshot(second);

    await expect(deletion.acceptByAdmin(second, key)).rejects.toMatchObject({ status: 409 });

    expect(await snapshot(second)).toEqual(before);
  });

  it('the last manager → 409 and nothing changes', async () => {
    await startAttempts(adminId);
    const before = await snapshot(adminId);
    const changed = jest.spyOn(app.get(RbacAudit), 'versionChanged');

    await expect(deletion.acceptByAdmin(adminId, newKey())).rejects.toMatchObject({
      response: { code: 'rbac_last_manager' },
    });

    expect(await snapshot(adminId)).toEqual(before);
    expect(changed).not.toHaveBeenCalled();
  });

  it('a failure at the last write rolls everything back', async () => {
    const id = await target();
    await startAttempts(id);
    const before = await snapshot(id);
    const changed = jest.spyOn(app.get(RbacAudit), 'versionChanged');
    jest.spyOn(app.get(DeletionJobsRepository), 'create').mockRejectedValue(new Error('disk full'));

    await expect(deletion.acceptByAdmin(id, newKey())).rejects.toMatchObject({
      status: 503,
      cause: { message: 'disk full' },
    });

    expect(await snapshot(id)).toEqual(before);
    expect(changed).not.toHaveBeenCalled();
  });

  it('lockPolicy and revokeAll refuse to run without a transaction', async () => {
    const id = await target();
    const revoker = app.get(UserAccessRevoker);

    await expect(revoker.lockPolicy()).rejects.toThrow();
    await expect(revoker.revokeAll(id)).rejects.toThrow();

    expect(await roleNamesOf(app, id)).toEqual(['user']);
  });

  it('deleteAll removes the attempt rows of this user only', async () => {
    const [id, other] = [await target(), await target()];
    await startAttempts(id);
    await startAttempts(other);

    await app.get(AccountChallenges).deleteAll(id);
    await app.get(EmailChangeChallengeRevoker).deleteAll(id);

    expect(await openAttempts(id)).toEqual([0, 0, 0]);
    expect(await openAttempts(other)).toEqual([1, 1, 1]);
  });

  describe('races', () => {
    const lockWaiters = async () => {
      const [row] = await query<{ count: string }>(
        app,
        `SELECT count(*) AS count FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      return Number(row.count);
    };

    /** Resolves when `count` transactions wait for a lock; fails instead of hanging. */
    const untilWaiting = async (count: number) => {
      for (let i = 0; i < 500; i += 1) {
        if ((await lockWaiters()) >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`never saw ${count} lock waiters`);
    };

    /**
     * Holds the policy row, starts the calls one by one (each is queued on a lock before the next
     * starts), then lets them go: they overlap for sure and get the lock in that order.
     */
    const overlapped = async (...calls: (() => Promise<unknown>)[]) => {
      const holder = app.get(DataSource).createQueryRunner();
      await holder.connect();
      await holder.startTransaction();
      let results: Promise<PromiseSettledResult<unknown>[]>;
      try {
        await holder.query('SELECT 1 FROM rbac_policy_state WHERE id = 1 FOR UPDATE');
        const started: Promise<unknown>[] = [];
        for (const call of calls) {
          const running = call();
          running.catch(() => undefined);
          started.push(running);
          await untilWaiting(started.length);
        }
        results = Promise.allSettled(started);
      } finally {
        await holder.commitTransaction();
        await holder.release();
      }
      return results;
    };

    const codeOf = (result: PromiseSettledResult<unknown>) =>
      result.status === 'rejected'
        ? (result.reason as { response?: { code?: string } }).response?.code
        : 'ok';

    it('two calls for one user → one job', async () => {
      const id = await target();
      const version = await readVersion(app);
      const key = newKey();

      const results = await overlapped(
        () => deletion.acceptByAdmin(id, key),
        () => deletion.acceptByAdmin(id, newKey()),
      );

      const accepted = { status: 'fulfilled', value: { jobId: key, status: 'queued' } };
      expect(results).toEqual([accepted, accepted]);
      expect(await jobs()).toHaveLength(1);
      expect(await readVersion(app)).toBe(version + 1);
    });

    it('one key for two targets at once → the second gets 409 and stays untouched', async () => {
      const [first, second] = [await target(), await target()];
      const version = await readVersion(app);
      const key = newKey();

      const results = await overlapped(
        () => deletion.acceptByAdmin(first, key),
        () => deletion.acceptByAdmin(second, key),
      );

      expect(results.map(codeOf)).toEqual(['ok', 'idempotency_key_conflict']);
      expect(await statusOf(second)).toBe('active');
      expect(await roleNamesOf(app, second)).toEqual(['user']);
      expect(await readVersion(app)).toBe(version + 1);
    });

    it('two admins delete each other → exactly one 409', async () => {
      const otherId = await insertUser(app, 'other-admin@example.com', 'active');
      await assignRole(app, otherId, 'admin');

      const results = await overlapped(
        () => deletion.acceptByAdmin(otherId, newKey()),
        () => deletion.acceptByAdmin(adminId, newKey()),
      );

      expect(results.map(codeOf)).toEqual(['ok', 'rbac_last_manager']);
      expect(await statusOf(adminId)).toBe('active');
      expect(await roleNamesOf(app, adminId)).toEqual(['admin']);
      expect(await jobs()).toHaveLength(1);
    });

    describe('with a registration confirmation', () => {
      const pendingRegistration = async () => {
        const { attemptId } = (await register(app)).json<ConfirmationRequired>();
        const code = mail.lastOtp();
        const [{ id }] = await query<{ id: string }>(app, 'SELECT id FROM users WHERE email = $1', [
          valid.email,
        ]);
        return { id, send: () => Promise.resolve(confirm(app, { attemptId, code })) };
      };

      it.each(['confirmation', 'deletion'] as const)(
        '%s first: no database error, ends deleting without roles',
        async (first) => {
          const { id, send } = await pendingRegistration();
          const remove = () => deletion.acceptByAdmin(id, newKey());
          const errors = jest.spyOn(Logger.prototype, 'error');

          const results = await overlapped(
            ...(first === 'confirmation' ? [send, remove] : [remove, send]),
          );

          expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
          const response = results[first === 'confirmation' ? 0 : 1] as PromiseFulfilledResult<{
            statusCode: number;
          }>;
          // Confirmed before the deletion, or refused because the deletion closed the attempt.
          expect(response.value.statusCode).toBe(first === 'confirmation' ? 200 : 400);
          expect(errors).not.toHaveBeenCalled();
          expect(await statusOf(id)).toBe('deleting');
          expect(await roleNamesOf(app, id)).toEqual([]);
        },
      );
    });

    it.each(['PUT roles', 'deletion'] as const)(
      '%s first, concurrent PUT roles and deletion: no roles remain',
      async (first) => {
        settings.confirmationEnabled = false;
        const admin = await signIn(app, 'root@example.com', ['admin']);
        const id = await target();
        const [{ id: roleId }] = await query<{ id: string }>(
          app,
          `SELECT id FROM roles WHERE name = 'user'`,
        );
        const put = () =>
          Promise.resolve(
            app.inject({
              method: 'PUT',
              url: `/admin/rbac/users/${id}/roles`,
              cookies: admin.cookies,
              payload: { roleIds: [roleId] },
            }),
          );
        const remove = () => deletion.acceptByAdmin(id, newKey());

        const results = await overlapped(
          ...(first === 'PUT roles' ? [put, remove] : [remove, put]),
        );

        expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
        const response = results[first === 'PUT roles' ? 0 : 1] as PromiseFulfilledResult<{
          statusCode: number;
        }>;
        expect(response.value.statusCode).toBe(first === 'PUT roles' ? 200 : 409);
        expect(await statusOf(id)).toBe('deleting');
        expect(await roleNamesOf(app, id)).toEqual([]);
      },
    );
  });
});
