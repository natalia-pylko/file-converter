import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { query } from '../../auth/registration/registration-test-kit';
import { grant } from '../../rbac/rbac-test-kit';
import { Actor, signIn } from '../users-kit';
import { newKey } from './deletion-kit';
import {
  deletionChallengesOf,
  postDeletion,
  SelfDeletionWorld,
  startSelfDeletionApp,
} from './self-deletion-kit';

const SELF = 'scn-self';
const ADMIN = 'scn-user-admin';

describe('closing a deletion code on email change and block (e2e)', () => {
  let world: SelfDeletionWorld;
  let app: NestFastifyApplication;
  let self: Actor;
  let admin: Actor;
  let body: { challengeId: string; code: string };

  beforeEach(async () => {
    world = await startSelfDeletionApp();
    app = world.app;
    await grant(app, SELF, 'users', ['delete', 'update']);
    await grant(app, ADMIN, 'users', ['update', 'update_any']);
    // Someone must keep rbac@manage, or blocking is refused.
    await grant(app, ADMIN, 'rbac', 'all');
    self = await signIn(app, 'self@example.com', [SELF]);
    admin = await signIn(app, 'admin@example.com', [ADMIN]);
    const { challengeId } = (
      await postDeletion(app, `/users/${self.id}/deletion-challenge`, self)
    ).json<{ challengeId: string }>();
    body = { challengeId, code: world.mail.lastOtp() };
  });

  afterEach(async () => {
    await world?.app.close();
    await world?.photos.cleanup();
  });

  const patch = async (payload: object) => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/users/${self.id}`,
      cookies: admin.cookies,
      payload,
    });
    expect(res.statusCode).toBe(200);
  };
  const confirm = async () =>
    (
      await postDeletion(app, `/users/${self.id}/deletion-confirm`, self, body, {
        'idempotency-key': newKey(),
      })
    ).statusCode;
  const reason = async () => (await deletionChallengesOf(app, self.id))[0].consumed_reason;
  const jobs = () => query(app, 'SELECT 1 FROM deletion_jobs');

  it('an admin changes the email: email_changed, the old code is 400', async () => {
    await patch({ email: 'moved@example.com' });

    expect(await reason()).toBe('email_changed');
    expect(await confirm()).toBe(400);
    expect(await jobs()).toEqual([]);
  });

  it('a confirmed self email change does the same', async () => {
    const started = await postDeletion(app, `/users/${self.id}/email-change`, self, {
      newEmail: 'moved@example.com',
    });
    expect(await reason()).toBeNull();
    const confirmed = await postDeletion(app, `/users/${self.id}/email-change/confirm`, self, {
      challengeId: started.json<{ challengeId: string }>().challengeId,
      code: world.mail.lastOtp(),
    });
    expect(confirmed.statusCode).toBe(200);

    expect(await reason()).toBe('email_changed');
    expect(await confirm()).toBe(400);
    expect(await jobs()).toEqual([]);
  });

  it('blocked and unblocked: user_inactive, the old code is 400', async () => {
    await patch({ status: 'blocked' });
    expect(await reason()).toBe('user_inactive');

    await patch({ status: 'active' });

    expect(await confirm()).toBe(400);
    expect(await jobs()).toEqual([]);
  });

  it('a display name change closes nothing: the code still works', async () => {
    await patch({ displayName: 'Ada' });

    expect(await reason()).toBeNull();
    expect(await confirm()).toBe(202);
  });
});
