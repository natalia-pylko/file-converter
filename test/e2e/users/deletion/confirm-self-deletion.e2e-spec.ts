import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { LoginChallengesRepository } from '@/modules/auth/login/confirmation/challenge/login-challenges.repository';
import { DeletionJobsRepository } from '@/modules/users/deletion/job/deletion-jobs.repository';
import { DeletionWorker } from '@/modules/users/deletion/worker/deletion.worker';
import { EmailChangeChallengesRepository } from '@/modules/users/email-change/challenge/email-change-challenges.repository';

import { cookieNamed, setCookies, tokenOf } from '../../../support/auth-cookies';
import { query } from '../../auth/registration/registration-test-kit';
import { grant, readVersion, roleNamesOf } from '../../rbac/rbac-test-kit';
import { Actor, getAs, PASSWORD, READER, setStatus, signIn } from '../users-kit';
import { newKey, overlapped, duringRawBlock } from './deletion-kit';
import {
  ageDeletionLetter,
  DELETER,
  deletionChallengesOf,
  postDeletion,
  SelfDeletionWorld,
  startSelfDeletionApp,
} from './self-deletion-kit';

const MANAGER = 'scn-manager';
const ADMIN = 'scn-user-admin';

describe('POST /users/:userId/deletion-confirm (e2e)', () => {
  let world: SelfDeletionWorld;
  let app: NestFastifyApplication;
  let self: Actor;
  let admin: Actor;

  const open = async (method?: ConfirmationMethod) => {
    world = await startSelfDeletionApp(method);
    app = world.app;
    await grant(app, MANAGER, 'rbac', 'all');
    await grant(app, ADMIN, 'users', ['delete', 'delete_any', 'update', 'update_any']);
    admin = await signIn(app, 'admin@example.com', [ADMIN, MANAGER]);
    self = await signIn(app, 'self@example.com', [DELETER]);
  };

  beforeEach(() => open());

  afterEach(async () => {
    jest.restoreAllMocks();
    await world?.app.close();
    await world?.photos.cleanup();
  });

  const start = async (actor = self) =>
    (await postDeletion(app, `/users/${actor.id}/deletion-challenge`, actor)).json<{
      challengeId: string;
    }>().challengeId;
  /** A real started challenge with the code from the letter. */
  const startWithCode = async (actor = self) => ({
    challengeId: await start(actor),
    code: world.mail.lastOtp(),
  });
  const confirm = (
    payload: unknown,
    key = newKey(),
    actor: Actor | null = self,
    id = self.id,
    headers: Record<string, string> = {},
  ) =>
    postDeletion(app, `/users/${id}/deletion-confirm`, actor ?? undefined, payload, {
      'idempotency-key': key,
      ...headers,
    });
  const wrongOf = ({ challengeId, code }: { challengeId: string; code: string }) => ({
    challengeId,
    code: code === '000000' ? '111111' : '000000',
  });

  const jobs = () =>
    query<{ id: string; user_id: string; status: string; attempts: number }>(
      app,
      'SELECT * FROM deletion_jobs',
    );
  const statusOf = async (id = self.id) =>
    (await query<{ status: string }>(app, 'SELECT status FROM users WHERE id = $1', [id]))[0]
      .status;
  const snapshot = async (id = self.id) => ({
    status: await statusOf(id),
    roles: await roleNamesOf(app, id),
    version: await readVersion(app),
    challenges: await deletionChallengesOf(app, id),
    jobs: await jobs(),
  });
  const expectCleared = (res: Parameters<typeof cookieNamed>[0]) => {
    for (const [name, path] of [
      ['access_token', '/'],
      ['refresh_token', '/auth/refresh'],
    ]) {
      const cookie = cookieNamed(res, name);
      expect(cookie).toMatch(new RegExp(`^${name}=;`));
      expect(cookie).toContain('Max-Age=0');
      expect(cookie).toContain(`Path=${path};`);
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Strict');
    }
  };

  describe('accepted', () => {
    it('by code: 202 receipt, deleting, no roles, version + 1, every code closed, cookies expired', async () => {
      const login = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: self.email, password: PASSWORD },
      });
      const now = new Date();
      await app
        .get(LoginChallengesRepository)
        .create(self.id, ConfirmationMethod.Otp, 'a'.repeat(64), now);
      await app
        .get(EmailChangeChallengesRepository)
        .create(self.id, 'new@example.com', ConfirmationMethod.Otp, 'a'.repeat(64), now);
      const body = await startWithCode();
      const version = await readVersion(app);
      const key = newKey();

      const res = await confirm(body, key);

      expect(res.statusCode).toBe(202);
      expect(res.json()).toEqual({
        jobId: key,
        status: 'queued',
        statusUrl: `/users/${self.id}/deletion-status`,
      });
      expectCleared(res);
      expect(await snapshot()).toMatchObject({
        status: 'deleting',
        roles: [],
        version: version + 1,
        challenges: [{ consumed_reason: 'confirmed' }],
        jobs: [{ id: key, user_id: self.id, status: 'queued', attempts: 0 }],
      });
      for (const table of ['login_challenges', 'email_change_challenges']) {
        const left = await query(
          app,
          `SELECT 1 FROM ${table} WHERE user_id = $1 AND consumed_at IS NULL`,
          [self.id],
        );
        expect(left).toEqual([]);
      }

      // Old tokens are signed and not expired, the status stops them.
      expect((await getAs(app, `/users/${self.id}`, self)).statusCode).toBe(401);
      const refresh = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        cookies: { refresh_token: tokenOf(login, 'refresh_token') },
      });
      expect(refresh.statusCode).toBe(401);
      const status = await app.inject({
        method: 'GET',
        url: `/users/${self.id}/deletion-status`,
        headers: { 'deletion-receipt': key },
      });
      expect(status.statusCode).toBe(200);
      expect(status.json()).toMatchObject({ jobId: key, status: 'queued' });
    });

    it('by link; a GET of the same address is 404 and changes nothing', async () => {
      await world.app.close();
      await world.photos.cleanup();
      await open(ConfirmationMethod.MagicLink);
      await start();
      const token = world.mail.lastLoginToken();

      const get = await app.inject({
        method: 'GET',
        url: `/users/${self.id}/deletion-confirm?token=${token}`,
        cookies: self.cookies,
      });
      expect(get.statusCode).toBe(404);
      expect(await statusOf()).toBe('active');

      expect((await confirm({ token })).statusCode).toBe(202);
      expect(await statusOf()).toBe('deleting');
    });

    it('after the worker is done the old email registers again', async () => {
      await confirm(await startWithCode());
      await app.get(DeletionWorker).runDue(new Date());
      expect(await statusOf()).toBe('deleted');

      const fresh = await signIn(app, self.email);

      expect(fresh.id).not.toBe(self.id);
    });
  });

  describe('a repeat after a lost 202', () => {
    it.each(['queued', 'running', 'failed', 'succeeded'])(
      'without a session, job %s: 202 with its status, nothing changes',
      async (status) => {
        const body = await startWithCode();
        const key = newKey();
        await confirm(body, key);
        await query(
          app,
          `UPDATE deletion_jobs SET status = $1::deletion_job_status, attempts = 5,
             lease_until = CASE WHEN $1 = 'running' THEN now() END,
             finished_at = CASE WHEN $1 = 'succeeded' THEN now() END`,
          [status],
        );
        const before = await snapshot();

        for (const actor of [null, self]) {
          const res = await confirm(body, key, actor);
          expect(res.statusCode).toBe(202);
          expect(res.json()).toMatchObject({ jobId: key, status });
          expectCleared(res);
        }

        expect(await snapshot()).toEqual(before);
      },
    );

    it('without a session an unknown key: 401, nothing written, no cookies touched', async () => {
      const body = await startWithCode();
      const before = await snapshot();

      const res = await confirm(body, newKey(), null);

      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ code: 'invalid_session' });
      expect(setCookies(res)).toEqual([]);
      expect(await snapshot()).toEqual(before);
    });

    it('another user’s key: 409 with and without a session', async () => {
      const other = await signIn(app, 'other@example.com', [DELETER]);
      const key = newKey();
      const otherBody = await startWithCode(other);
      expect((await confirm(otherBody, key, other, other.id)).statusCode).toBe(202);
      const body = await startWithCode();
      const before = await snapshot();

      for (const actor of [self, null]) {
        const res = await confirm(body, key, actor);
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: 'idempotency_key_conflict' });
      }
      expect(await snapshot()).toEqual(before);
    });

    it('another user signed in meanwhile: 202, but their cookies stay', async () => {
      const body = await startWithCode();
      const key = newKey();
      await confirm(body, key);
      const other = await signIn(app, 'other@example.com', [DELETER]);

      const res = await confirm(body, key, other);

      expect(res.statusCode).toBe(202);
      expect(setCookies(res)).toEqual([]);
    });

    it('without a session from an unknown origin: 403', async () => {
      const body = await startWithCode();
      const key = newKey();
      await confirm(body, key);

      const res = await confirm(body, key, null, self.id, { origin: 'https://evil.example' });

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
    });
  });

  describe('refused', () => {
    it('5 wrong codes: 400 each, then 429 even for the right one', async () => {
      const body = await startWithCode();

      for (let i = 1; i <= 5; i++) {
        expect((await confirm(wrongOf(body))).statusCode).toBe(400);
      }
      expect((await confirm(body)).statusCode).toBe(429);

      expect((await deletionChallengesOf(app, self.id))[0]).toMatchObject({
        attempts: 5,
        consumed_reason: 'attempts_exhausted',
      });
      expect(await statusOf()).toBe('active');
    });

    it('expired, another method, someone else’s and an unknown challenge: 400, attempts stay', async () => {
      const other = await signIn(app, 'other@example.com', [DELETER]);
      const foreign = await startWithCode(other);
      const body = await startWithCode();

      expect((await confirm(foreign)).statusCode).toBe(400);
      const token = `${body.challengeId}.${'A'.repeat(43)}`;
      expect((await confirm({ token })).statusCode).toBe(400);
      await ageDeletionLetter(app, body.challengeId, 600);
      expect((await confirm(body)).statusCode).toBe(400);

      expect(await deletionChallengesOf(app, self.id)).toMatchObject([
        { attempts: 0, consumed_at: null },
      ]);
      expect(await deletionChallengesOf(app, other.id)).toMatchObject([
        { attempts: 0, consumed_at: null },
      ]);
      expect(await jobs()).toEqual([]);
    });

    it('the old code after a resend: 400, the new one: 202', async () => {
      const body = await startWithCode();
      await ageDeletionLetter(app, body.challengeId, 61);
      await postDeletion(app, `/users/${self.id}/deletion-challenge/resend`, self, {
        challengeId: body.challengeId,
      });
      const code = world.mail.lastOtp();

      // 1 of a million: the new code may be equal to the old one.
      if (code !== body.code) {
        expect((await confirm(body)).statusCode).toBe(400);
      }
      expect((await confirm({ ...body, code })).statusCode).toBe(202);
    });

    it('the last RBAC manager: 409, everything stays and the code still works', async () => {
      await grant(app, MANAGER, 'users', ['delete']);
      const body = await startWithCode(admin);
      const before = await snapshot(admin.id);

      const res = await confirm(body, newKey(), admin, admin.id);

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'rbac_last_manager' });
      expect(setCookies(res)).toEqual([]);
      expect(await snapshot(admin.id)).toEqual(before);

      await signIn(app, 'second@example.com', [MANAGER]);
      expect((await confirm(body, newKey(), admin, admin.id)).statusCode).toBe(202);
    });

    it('the job cannot be written: 503, everything stays, the retry works', async () => {
      const body = await startWithCode();
      const key = newKey();
      const before = await snapshot();
      jest
        .spyOn(app.get(DeletionJobsRepository), 'create')
        .mockRejectedValueOnce(new Error('disk full'));

      const res = await confirm(body, key);

      expect(res.statusCode).toBe(503);
      expect(setCookies(res)).toEqual([]);
      expect(await snapshot()).toEqual(before);
      expect((await confirm(body, key)).statusCode).toBe(202);
    });

    it('access: another id → 403, no users@delete → 403; bad key or body → 400', async () => {
      const reader = await signIn(app, 'reader@example.com', [READER]);
      const body = await startWithCode();

      const foreign = await confirm(body, newKey(), self, admin.id);
      expect(foreign.statusCode).toBe(403);
      expect(foreign.json()).toMatchObject({ code: 'ownership_denied' });
      const denied = await confirm(body, newKey(), reader, reader.id);
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toMatchObject({ code: 'permission_denied' });

      for (const key of ['A'.repeat(32), 'a'.repeat(31)]) {
        expect((await confirm(body, key)).statusCode).toBe(400);
      }
      const noKey = await postDeletion(app, `/users/${self.id}/deletion-confirm`, self, body);
      expect(noKey.statusCode).toBe(400);
      for (const bad of [
        {},
        { challengeId: body.challengeId },
        { ...body, code: '12345' },
        { ...body, token: `${body.challengeId}.${'A'.repeat(43)}` },
        { token: 'x' },
      ]) {
        expect((await confirm(bad)).statusCode).toBe(400);
      }
      expect(await jobs()).toEqual([]);
    });
  });

  describe('races', () => {
    type Reply = { statusCode: number; json: () => { jobId: string } };
    const repliesOf = (results: PromiseSettledResult<unknown>[]) =>
      results.map((result) => (result as PromiseFulfilledResult<Reply>).value);

    it.each(['different keys', 'the same key'])(
      'two confirms with %s: one job, both get it',
      async (keys) => {
        const body = await startWithCode();
        const version = await readVersion(app);
        const first = newKey();
        const second = keys === 'the same key' ? first : newKey();

        const replies = repliesOf(
          await overlapped(
            app,
            () => Promise.resolve(confirm(body, first)),
            () => Promise.resolve(confirm(body, second)),
          ),
        );

        expect(replies.map((res) => res.statusCode)).toEqual([202, 202]);
        expect(replies.map((res) => res.json().jobId)).toEqual([first, first]);
        expect(await jobs()).toHaveLength(1);
        expect(await readVersion(app)).toBe(version + 1);
      },
    );

    it('the same key again with a wrong code, waiting behind the first: still 202', async () => {
      const body = await startWithCode();
      const key = newKey();

      const replies = repliesOf(
        await overlapped(
          app,
          () => Promise.resolve(confirm(body, key)),
          () => Promise.resolve(confirm(wrongOf(body), key)),
        ),
      );

      expect(replies.map((res) => res.statusCode)).toEqual([202, 202]);
      expect(await jobs()).toHaveLength(1);
    });

    it.each(['confirm', 'admin DELETE'])(
      '%s first, with the other at once: one job, both get it',
      async (first) => {
        const body = await startWithCode();
        const send = () => Promise.resolve(confirm(body));
        const remove = () =>
          Promise.resolve(
            app.inject({
              method: 'DELETE',
              url: `/users/${self.id}`,
              cookies: admin.cookies,
              headers: { 'idempotency-key': newKey() },
            }),
          );

        const replies = repliesOf(
          await overlapped(app, ...(first === 'confirm' ? [send, remove] : [remove, send])),
        );

        expect(replies.map((res) => res.statusCode)).toEqual([202, 202]);
        const [job, ...rest] = await jobs();
        expect(rest).toEqual([]);
        expect(replies.map((res) => res.json().jobId)).toEqual([job.id, job.id]);
        expect((await deletionChallengesOf(app, self.id))[0].consumed_reason).toBe(
          first === 'confirm' ? 'confirmed' : 'job_exists',
        );
      },
    );

    it('blocked while the confirm waits: the block closed the challenge, 400, no job', async () => {
      const body = await startWithCode();
      const block = () => Promise.resolve(blockSelf());

      const replies = repliesOf(await overlapped(app, block, () => Promise.resolve(confirm(body))));

      expect(replies.map((res) => res.statusCode)).toEqual([200, 400]);
      expect((await deletionChallengesOf(app, self.id))[0].consumed_reason).toBe('user_inactive');
      expect(await statusOf()).toBe('blocked');
      expect(await roleNamesOf(app, self.id)).toContain(DELETER);
      expect(await jobs()).toEqual([]);
    });

    it('blocked by something that leaves the code open: 401, and the closed challenge is committed', async () => {
      const body = await startWithCode();
      const res = await duringRawBlock(app, self.id, () => Promise.resolve(confirm(body)));

      expect(res.statusCode).toBe(401);

      expect((await deletionChallengesOf(app, self.id))[0].consumed_reason).toBe('user_inactive');
      expect(await jobs()).toEqual([]);
    });

    it('confirmed while the block waits: the block is refused, still deleting', async () => {
      const body = await startWithCode();

      const replies = repliesOf(
        await overlapped(
          app,
          () => Promise.resolve(confirm(body)),
          () => Promise.resolve(blockSelf()),
        ),
      );

      expect(replies.map((res) => res.statusCode)).toEqual([202, 409]);
      expect(await statusOf()).toBe('deleting');
    });

    const blockSelf = () =>
      app.inject({
        method: 'PATCH',
        url: `/users/${self.id}`,
        cookies: admin.cookies,
        payload: { status: 'blocked' },
      });
  });

  it('a user blocked after the letter has no session: 401, the code stays unused', async () => {
    const body = await startWithCode();
    await setStatus(app, self.id, 'blocked');

    expect((await confirm(body)).statusCode).toBe(401);

    expect(await statusOf()).toBe('blocked');
    expect(await deletionChallengesOf(app, self.id)).toMatchObject([
      { attempts: 0, consumed_at: null },
    ]);
    expect(await jobs()).toEqual([]);
  });
});
