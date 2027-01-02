import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { UsersService } from '@/modules/users/users.service';

import { PERMISSION_DENIED, signIn, unknownId } from '../users-kit';
import {
  ageLetter,
  challengesOf,
  EDITOR,
  EmailChangeWorld,
  emailOf,
  postAs,
  startEmailChangeApp,
  VIEWER,
} from './email-change-kit';

const OWNERSHIP_DENIED = {
  statusCode: 403,
  error: 'Forbidden',
  message: 'Not allowed for this resource',
  code: 'ownership_denied',
};

describe('POST /users/:userId/email-change (e2e)', () => {
  let world: EmailChangeWorld;
  let app: NestFastifyApplication;

  const start = (id: string, payload: unknown, actor?: Parameters<typeof postAs>[3]) =>
    postAs(app, `/users/${id}/email-change`, payload, actor);

  beforeEach(async () => {
    world = await startEmailChangeApp();
    app = world.app;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await world.app.close();
    await world.photos.cleanup();
  });

  it('202: a code goes only to the new address; no email or secret in the answer; email unchanged', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);

    const res = await start(self.id, { newEmail: '  New+Tag@Example.com ' }, self);

    expect(res.statusCode).toBe(202);
    const body = res.json<Record<string, unknown>>();
    expect(body).toEqual({
      confirmationRequired: true,
      method: 'otp',
      challengeId: expect.any(String) as unknown,
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
    expect(world.mail.lastLetter().to).toBe('new+tag@example.com');
    expect(res.body).not.toContain('example.com');
    expect(res.body).not.toContain(world.mail.lastOtp());
    const [row] = await challengesOf(app, self.id);
    expect(row).toMatchObject({
      id: body.challengeId,
      new_email: 'new+tag@example.com',
      attempts: 0,
    });
    expect(row.secret_hash).not.toContain(world.mail.lastOtp());
    expect(await emailOf(app, self.id)).toBe('self@example.com');
  });

  it('someone else’s id, even a missing one: 403 ownership_denied before any lookup, no letter', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    const other = await signIn(app, 'other@example.com', [EDITOR]);
    const lookup = jest.spyOn(app.get(UsersService), 'findStatusByIdWithLock');

    for (const id of [other.id, unknownId()]) {
      const res = await start(id, { newEmail: 'new@example.com' }, self);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(OWNERSHIP_DENIED);
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(world.mail.sent).toHaveLength(0);
  });

  it('without users@update: 403 permission_denied', async () => {
    const viewer = await signIn(app, 'viewer@example.com', [VIEWER]);

    const res = await start(viewer.id, { newEmail: 'new@example.com' }, viewer);

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(PERMISSION_DENIED);
  });

  it('without a session: 401', async () => {
    const res = await start(unknownId(), { newEmail: 'new@example.com' });

    expect(res.statusCode).toBe(401);
  });

  it.each([
    ['method from the client', { newEmail: 'new@example.com', method: 'magic_link' }],
    ['an invalid address', { newEmail: 'not-an-email' }],
    ['no address', {}],
    ['a number', { newEmail: 42 }],
  ])('%s: 400, nothing created', async (_case, payload) => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);

    const res = await start(self.id, payload, self);

    expect(res.statusCode).toBe(400);
    expect(await challengesOf(app, self.id)).toHaveLength(0);
  });

  it('the current address (after normalization): 409 email_unchanged', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);

    const res = await start(self.id, { newEmail: 'SELF@example.com' }, self);

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'email_unchanged' });
  });

  it('an address of another user: 409, no letter', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    await signIn(app, 'taken@example.com');

    const res = await start(self.id, { newEmail: 'taken@example.com' }, self);

    expect(res.statusCode).toBe(409);
    expect(world.mail.sent).toHaveLength(0);
  });

  it('again within 60 s: 429 with Retry-After, the first challenge stays open', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    await start(self.id, { newEmail: 'a@example.com' }, self);

    const res = await start(self.id, { newEmail: 'b@example.com' }, self);

    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(55);
    const rows = await challengesOf(app, self.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ new_email: 'a@example.com', consumed_at: null });
    expect(world.mail.sent).toHaveLength(1);
  });

  it('after the pause: the old challenge is `replaced`, the new one is open', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    const first = await start(self.id, { newEmail: 'a@example.com' }, self);
    await ageLetter(app, first.json<{ challengeId: string }>().challengeId, 61);

    const res = await start(self.id, { newEmail: 'b@example.com' }, self);

    expect(res.statusCode).toBe(202);
    const rows = await challengesOf(app, self.id);
    expect(rows.map((row) => row.consumed_reason)).toEqual(['replaced', null]);
    expect(world.mail.lastLetter().to).toBe('b@example.com');
  });

  it('the 6th letter in an hour: 429 too_many_email_change_letters', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    for (let i = 1; i <= 5; i++) {
      const res = await start(self.id, { newEmail: `n${i}@example.com` }, self);
      expect(res.statusCode).toBe(202);
      await ageLetter(app, res.json<{ challengeId: string }>().challengeId, 61);
    }

    const res = await start(self.id, { newEmail: 'n6@example.com' }, self);

    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'too_many_email_change_letters' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(world.mail.sent).toHaveLength(5);
  });

  it('SMTP down: 503 with challengeId and retryAfterSeconds, the challenge is kept', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);
    world.mail.failNext = true;

    const res = await start(self.id, { newEmail: 'new@example.com' }, self);

    expect(res.statusCode).toBe(503);
    const body = res.json<{ challengeId: string }>();
    expect(body).toMatchObject({
      code: 'confirmation_email_not_sent',
      confirmationRequired: true,
      method: 'otp',
      retryAfterSeconds: expect.any(Number) as unknown,
    });
    expect(res.body).not.toContain('new@example.com');
    const [row] = await challengesOf(app, self.id);
    expect(row).toMatchObject({ id: body.challengeId, consumed_at: null });
  });

  it('two parallel starts: exactly one open challenge', async () => {
    const self = await signIn(app, 'self@example.com', [EDITOR]);

    const results = await Promise.all([
      start(self.id, { newEmail: 'a@example.com' }, self),
      start(self.id, { newEmail: 'b@example.com' }, self),
    ]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([202, 429]);
    const open = (await challengesOf(app, self.id)).filter((row) => row.consumed_at === null);
    expect(open).toHaveLength(1);
  });
});
