import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { LoginChallengesRepository } from '@/modules/auth/login/confirmation/challenge/login-challenges.repository';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';
import { RbacAudit } from '@/modules/rbac/rbac-audit';
import { DeletionChallengesRepository } from '@/modules/users/deletion/challenge/deletion-challenges.repository';
import { DeletionJobsRepository } from '@/modules/users/deletion/job/deletion-jobs.repository';
import { UserAnonymizer } from '@/modules/users/deletion/user-anonymizer';
import { UserDeletionService } from '@/modules/users/deletion/user-deletion.service';
import { EmailChangeChallengesRepository } from '@/modules/users/email-change/challenge/email-change-challenges.repository';

import { query, startApp } from '../../auth/registration/registration-test-kit';
import { assignRole, grant, readVersion, resetRbac, roleNamesOf } from '../../rbac/rbac-test-kit';
import { PASSWORD, signIn } from '../users-kit';
import { newKey, overlapped } from './deletion-kit';

const EMAIL = 'target@example.com';

describe('Anonymizing a deleted user (e2e, service)', () => {
  let app: NestFastifyApplication;
  let anonymizer: UserAnonymizer;
  let userId: string;
  let jobId: string;
  /** Milliseconds on purpose: the value must survive the timestamptz round trip. */
  const lease = new Date('2026-01-01T00:05:00.123Z');

  beforeEach(async () => {
    const started = await startApp(ConfirmationMethod.Otp);
    app = started.app;
    started.settings.confirmationEnabled = false;
    await resetRbac(app);
    await grant(app, 'user', 'users', ['read']);
    anonymizer = app.get(UserAnonymizer);

    ({ id: userId } = await signIn(app, EMAIL));
    await query(app, `UPDATE users SET display_name = 'Target' WHERE id = $1`, [userId]);
    jobId = newKey();
    await app.get(UserDeletionService).acceptByAdmin(userId, jobId);
    await startAttempts(userId);
    await claim(jobId);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  const startAttempts = async (id: string) => {
    const now = new Date();
    const hash = newKey() + newKey();
    await app.get(EmailConfirmationsService).create(id, ConfirmationMethod.Otp, hash, now);
    await app.get(LoginChallengesRepository).create(id, ConfirmationMethod.Otp, hash, now);
    await app
      .get(EmailChangeChallengesRepository)
      .create(id, `${newKey()}@example.com`, ConfirmationMethod.Otp, hash, now);
    await app.get(DeletionChallengesRepository).create(id, ConfirmationMethod.Otp, hash, now);
  };

  /** What the worker of step 8 does when it takes the job. */
  const claim = (id: string) =>
    query(
      app,
      `UPDATE deletion_jobs SET status = 'running', attempts = 1, lease_until = $2 WHERE id = $1`,
      [id, lease],
    );

  const userRow = async (id = userId) =>
    (
      await query<Record<string, unknown>>(
        app,
        `SELECT id, email, password_hash, status, display_name, photo_key, created_at, updated_at
         FROM users WHERE id = $1`,
        [id],
      )
    )[0];

  const jobRow = async (id = jobId) =>
    (
      await query<Record<string, unknown>>(app, 'SELECT * FROM deletion_jobs WHERE id = $1', [id])
    )[0];

  const attemptRows = async (id = userId) => {
    const [row] = await query<Record<string, string>>(
      app,
      `SELECT
         (SELECT count(*) FROM email_confirmations WHERE user_id = $1) AS registration,
         (SELECT count(*) FROM login_challenges WHERE user_id = $1) AS login,
         (SELECT count(*) FROM email_change_challenges WHERE user_id = $1) AS email,
         (SELECT count(*) FROM deletion_challenges WHERE user_id = $1) AS deletion`,
      [id],
    );
    return [row.registration, row.login, row.email, row.deletion].map(Number);
  };

  /** What any outcome but `done` must leave as it was. */
  const snapshot = async (id = userId, job = jobId) => ({
    user: await userRow(id),
    job: await jobRow(job),
    roles: await roleNamesOf(app, id),
    version: await readVersion(app),
    attempts: await attemptRows(id),
  });

  const login = (email: string) =>
    app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: PASSWORD } });

  it('clears every personal field and the attempts, keeps id and created_at, closes the job', async () => {
    const before = await userRow();
    const version = await readVersion(app);
    const { tombstone_email: tombstone } = await jobRow();

    expect(await anonymizer.finalize(jobId, lease)).toBe('done');

    expect(await userRow()).toMatchObject({
      id: userId,
      email: tombstone,
      password_hash: null,
      status: 'deleted',
      display_name: null,
      photo_key: null,
      created_at: before.created_at,
    });
    expect(await attemptRows()).toEqual([0, 0, 0, 0]);
    const job = await jobRow();
    expect(job).toMatchObject({ status: 'succeeded', lease_until: null, next_attempt_at: null });
    expect(job.finished_at).not.toBeNull();
    // No roles were left: the policy did not change.
    expect(await readVersion(app)).toBe(version);
  });

  it("leaves another user's row, roles, attempts and running job as they were", async () => {
    const { id: otherId } = await signIn(app, 'bystander@example.com');
    await query(app, `UPDATE users SET display_name = 'Bystander' WHERE id = $1`, [otherId]);
    const otherJobId = newKey();
    await app.get(UserDeletionService).acceptByAdmin(otherId, otherJobId);
    await assignRole(app, otherId, 'user');
    await startAttempts(otherId);
    await claim(otherJobId);
    // The target gets a role too, so that the role delete runs.
    await assignRole(app, userId, 'user');
    const before = await snapshot(otherId, otherJobId);

    expect(await anonymizer.finalize(jobId, lease)).toBe('done');

    // The version moves with the target's role.
    expect(await snapshot(otherId, otherJobId)).toEqual({
      ...before,
      version: before.version + 1,
    });
  });

  it('a role that appeared after the acceptance is removed, version + 1', async () => {
    await assignRole(app, userId, 'user');
    const version = await readVersion(app);
    const changed = jest.spyOn(app.get(RbacAudit), 'versionChanged');

    expect(await anonymizer.finalize(jobId, lease)).toBe('done');

    expect(await roleNamesOf(app, userId)).toEqual([]);
    expect(await readVersion(app)).toBe(version + 1);
    expect(changed.mock.calls).toEqual([[version + 1, 'user_deletion']]);
  });

  it('a repeat changes nothing', async () => {
    await anonymizer.finalize(jobId, lease);
    const before = await snapshot();

    expect(await anonymizer.finalize(jobId, lease)).toBe('already_done');

    expect(await snapshot()).toEqual(before);
  });

  it("another worker's lease → nothing changes", async () => {
    const before = await snapshot();

    expect(await anonymizer.finalize(jobId, new Date(lease.getTime() - 1))).toBe('lease_lost');

    expect(await snapshot()).toEqual(before);
  });

  it('a photo that is still there → nothing changes', async () => {
    await query(app, `UPDATE users SET photo_key = 'left-over' WHERE id = $1`, [userId]);
    const before = await snapshot();

    expect(await anonymizer.finalize(jobId, lease)).toBe('photo_present');

    expect(await snapshot()).toEqual(before);
  });

  it('a failure at the last write rolls everything back', async () => {
    await assignRole(app, userId, 'user');
    const before = await snapshot();
    const changed = jest.spyOn(app.get(RbacAudit), 'versionChanged');
    jest
      .spyOn(app.get(DeletionJobsRepository), 'markSucceeded')
      .mockRejectedValue(new Error('disk full'));

    await expect(anonymizer.finalize(jobId, lease)).rejects.toThrow('disk full');

    expect(await snapshot()).toEqual(before);
    expect(changed).not.toHaveBeenCalled();
  });

  it('two calls at once → one done, one already_done', async () => {
    const results = await overlapped(
      app,
      () => anonymizer.finalize(jobId, lease),
      () => anonymizer.finalize(jobId, lease),
    );

    expect(results).toEqual([
      { status: 'fulfilled', value: 'done' },
      { status: 'fulfilled', value: 'already_done' },
    ]);
  });

  it('the old email registers again as a new user with only the user role', async () => {
    await anonymizer.finalize(jobId, lease);

    const fresh = await signIn(app, EMAIL);

    expect(fresh.id).not.toBe(userId);
    expect(await roleNamesOf(app, fresh.id)).toEqual(['user']);
    expect(await userRow()).toMatchObject({ status: 'deleted' });
  });

  it('nobody can log in with the tombstone or the old email', async () => {
    await anonymizer.finalize(jobId, lease);
    const { email } = await userRow();

    expect((await login(email as string)).statusCode).toBe(401);
    expect((await login(EMAIL)).statusCode).toBe(401);
  });
});
