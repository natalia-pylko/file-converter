import { readdir } from 'node:fs/promises';

import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { LoginChallengesRepository } from '@/modules/auth/login/confirmation/challenge/login-challenges.repository';
import { LoginConfirmationSecretService } from '@/modules/auth/login/confirmation/login-confirmation-secret.service';
import { PhotoStorage } from '@/modules/users/common/photo-storage';
import { PHOTO_STORAGE_MARKER } from '@/modules/users/common/photo-storage.constants';
import { DeletionChallengesRepository } from '@/modules/users/deletion/challenge/deletion-challenges.repository';
import { DeletionJobsRepository } from '@/modules/users/deletion/job/deletion-jobs.repository';
import { UserDeletionService } from '@/modules/users/deletion/user-deletion.service';
import { DeletionWorker } from '@/modules/users/deletion/worker/deletion.worker';
import { EmailChangeChallengesRepository } from '@/modules/users/email-change/challenge/email-change-challenges.repository';
import { EmailChangeSecretService } from '@/modules/users/email-change/email-change-secret.service';

import { truncateTables } from '../../../support/db-utils';
import { query } from '../../auth/registration/registration-test-kit';
import { grant } from '../../rbac/rbac-test-kit';
import { filePart, jpeg, putPhoto } from '../photo/photo-kit';
import { Actor, resetWorld, signIn, startViewApp, ViewApp } from '../users-kit';
import { newKey } from './deletion-kit';

const ADMIN = 'scn-delete-admin';
const SELF_EDITOR = 'scn-self-editor';
const CODE = '123456';

describe('User deletion against requests in flight (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let admin: Actor;
  let victim: Actor;

  beforeEach(async () => {
    for (const level of ['warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
    world = await startViewApp();
    app = world.app;
    await resetWorld(app);
    await truncateTables(app, 'storage_cleanup_jobs');
    await grant(app, ADMIN, 'users', ['delete', 'delete_any', 'update', 'update_any']);
    await grant(app, SELF_EDITOR, 'users', ['update', 'delete']);
    await grant(app, 'scn-manager', 'rbac', 'all');
    admin = await signIn(app, 'admin@example.com', [ADMIN, 'scn-manager']);
    victim = await signIn(app, 'victim@example.com', [SELF_EDITOR]);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  const userRow = async (id: string) =>
    (
      await query<{ email: string; status: string; photo_key: string | null }>(
        app,
        'SELECT email, status, photo_key FROM users WHERE id = $1',
        [id],
      )
    )[0];

  const lockWaiters = async () => {
    const [row] = await query<{ count: string }>(
      app,
      `SELECT count(*) AS count FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    return Number(row.count);
  };

  /** Runs `request` while the deletion has done all its writes but the job and is not committed. */
  const duringDeletion = async <T>(request: () => Promise<T>): Promise<T> => {
    const jobs = app.get(DeletionJobsRepository);
    const create = jobs.create.bind(jobs) as DeletionJobsRepository['create'];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let entered: () => void = () => undefined;
    const inside = new Promise<void>((resolve) => (entered = resolve));
    jest.spyOn(jobs, 'create').mockImplementationOnce(async (...args) => {
      entered();
      await gate;
      return create(...args);
    });
    const deletion = app.get(UserDeletionService).acceptByAdmin(victim.id, newKey());
    await inside;
    const running = request();
    try {
      // The request must really be queued behind the deletion, not run after it.
      for (let i = 0; i < 500 && (await lockWaiters()) < 1; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(await lockWaiters()).toBeGreaterThanOrEqual(1);
    } finally {
      release();
    }
    await deletion;
    return running;
  };

  it('an email change confirm waiting on the deletion changes nothing', async () => {
    const challenge = await app
      .get(EmailChangeChallengesRepository)
      .create(
        victim.id,
        'new@example.com',
        ConfirmationMethod.Otp,
        app.get(EmailChangeSecretService).hash(CODE),
        new Date(),
      );

    const res = await duringDeletion(async () =>
      app.inject({
        method: 'POST',
        url: `/users/${victim.id}/email-change/confirm`,
        cookies: victim.cookies,
        payload: { challengeId: challenge.id, code: CODE },
      }),
    );

    expect(res.statusCode).toBe(400);
    expect(await userRow(victim.id)).toMatchObject({
      email: 'victim@example.com',
      status: 'deleting',
    });
  });

  it('a self deletion start waiting on the deletion: 409, no challenge', async () => {
    const res = await duringDeletion(async () =>
      app.inject({
        method: 'POST',
        url: `/users/${victim.id}/deletion-challenge`,
        cookies: victim.cookies,
      }),
    );

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'deletion_already_started' });
    expect(await query(app, 'SELECT 1 FROM deletion_challenges')).toEqual([]);
  });

  it('a deletion letter resend waiting on the deletion: 409, the code is not replaced', async () => {
    const twoMinutesAgo = new Date(Date.now() - 120_000);
    const { id: challengeId } = await app
      .get(DeletionChallengesRepository)
      .create(victim.id, ConfirmationMethod.Otp, 'a'.repeat(64), twoMinutesAgo);

    const res = await duringDeletion(async () =>
      app.inject({
        method: 'POST',
        url: `/users/${victim.id}/deletion-challenge/resend`,
        cookies: victim.cookies,
        payload: { challengeId },
      }),
    );

    expect(res.statusCode).toBe(409);
    expect(
      await query(app, 'SELECT secret_hash, consumed_reason FROM deletion_challenges'),
    ).toEqual([{ secret_hash: 'a'.repeat(64), consumed_reason: 'job_exists' }]);
  });

  it('a login confirm waiting on the deletion issues no cookies', async () => {
    const challenge = await app
      .get(LoginChallengesRepository)
      .create(
        victim.id,
        ConfirmationMethod.Otp,
        app.get(LoginConfirmationSecretService).hash(CODE),
        new Date(),
      );

    const res = await duringDeletion(async () =>
      app.inject({
        method: 'POST',
        url: '/auth/login/confirm',
        payload: { attemptId: challenge.id, code: CODE },
      }),
    );

    expect(res.statusCode).toBe(400);
    expect(res.cookies).toEqual([]);
  });

  it('an unblock waiting on the deletion does not bring the user back', async () => {
    await app
      .get(DataSource)
      .query(`UPDATE users SET status = 'blocked' WHERE id = $1`, [victim.id]);

    const res = await duringDeletion(async () =>
      app.inject({
        method: 'PATCH',
        url: `/users/${victim.id}`,
        cookies: admin.cookies,
        payload: { status: 'active' },
      }),
    );

    expect(res.statusCode).toBe(409);
    expect(await userRow(victim.id)).toMatchObject({ status: 'deleting' });
  });

  it('a photo upload that outlives the whole deletion leaves no file behind', async () => {
    const storage = app.get(PhotoStorage);
    const write = storage.write.bind(storage) as PhotoStorage['write'];
    jest.spyOn(storage, 'write').mockImplementationOnce(async (...args) => {
      await write(...args);
      // The object exists, the profile does not point to it yet.
      await app.get(UserDeletionService).acceptByAdmin(victim.id, newKey());
      await app.get(DeletionWorker).runDue(new Date());
    });

    const res = await putPhoto(app, victim.id, [filePart(await jpeg(64, 64))], admin);

    expect(res.statusCode).toBe(409);
    expect(await userRow(victim.id)).toMatchObject({ status: 'deleted', photo_key: null });
    expect(
      (await readdir(world.photos.dir)).filter((name) => name !== PHOTO_STORAGE_MARKER),
    ).toEqual([]);
  });
});
