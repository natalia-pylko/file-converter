import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { MailService } from '@/core/mail/mail.service';
import { LoginConfirmationSettings } from '@/modules/auth/login/confirmation/login-confirmation-settings';
import { EmailChangeSettings } from '@/modules/users/email-change/email-change-settings';

import { FakeMailService } from '../../../support/fake-mail.service';
import { grant } from '../../rbac/rbac-test-kit';
import { Actor, PASSWORD, resetWorld, signIn, startViewApp, ViewApp } from '../users-kit';
import { challengesOf, CONFIRM_URL, EDITOR, emailOf, postAs } from './email-change-kit';

const ADMIN = 'scn-user-admin';
/** Someone must keep `rbac@manage`, or blocking any user is refused (last-admin rule). */
const RBAC_ADMIN = 'scn-rbac-admin';

// Course 1.3.1 steps 11–12 and human-check 07 item 5: a change of email or status closes the
// codes already sent, in the same transaction as the change.
describe('closing email change and login codes (e2e)', () => {
  let world: ViewApp;
  let app: NestFastifyApplication;
  let mail: FakeMailService;
  /** Mutable: sessions are made with login confirmation off, then it is switched on. */
  let loginSettings: { enabled: boolean; method: ConfirmationMethod; confirmUrl: string };
  let self: Actor;
  let admin: Actor;

  const patchAs = (actor: Actor, id: string, payload: object) =>
    app.inject({
      method: 'PATCH',
      url: `/users/${id}`,
      cookies: actor.cookies,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(payload),
    });
  const startChange = async (): Promise<{ challengeId: string; code: string }> => {
    const res = await postAs(
      app,
      `/users/${self.id}/email-change`,
      { newEmail: 'new@example.com' },
      self,
    );
    return { challengeId: res.json<{ challengeId: string }>().challengeId, code: mail.lastOtp() };
  };
  /** Password login with confirmation on: a code goes to the current (old) address. */
  const startLogin = async (): Promise<{ attemptId: string; code: string }> => {
    loginSettings.enabled = true;
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: self.email, password: PASSWORD },
    });
    expect(res.statusCode).toBe(202);
    expect(mail.lastLetter().to).toBe(self.email);
    return { attemptId: res.json<{ attemptId: string }>().attemptId, code: mail.lastOtp() };
  };
  const loginReasonOf = async (attemptId: string): Promise<string | null> => {
    const [row] = await app
      .get(DataSource)
      .query<
        { consumed_reason: string | null }[]
      >('SELECT consumed_reason FROM login_challenges WHERE id = $1', [attemptId]);
    return row.consumed_reason;
  };

  beforeEach(async () => {
    mail = new FakeMailService();
    loginSettings = {
      enabled: false,
      method: ConfirmationMethod.Otp,
      confirmUrl: 'http://localhost:5174/confirm-login',
    };
    world = await startViewApp({
      overrides: [
        { provide: MailService, useValue: mail },
        { provide: LoginConfirmationSettings, useValue: loginSettings },
        {
          provide: EmailChangeSettings,
          useValue: { method: ConfirmationMethod.Otp, confirmUrl: CONFIRM_URL },
        },
      ],
    });
    app = world.app;
    await resetWorld(app);
    await app.get(DataSource).query('TRUNCATE TABLE login_challenges CASCADE');
    await grant(app, EDITOR, 'users', ['read', 'update']);
    await grant(app, ADMIN, 'users', ['read', 'update', 'update_any']);
    await grant(app, RBAC_ADMIN, 'rbac', ['manage']);
    self = await signIn(app, 'self@example.com', [EDITOR]);
    admin = await signIn(app, 'admin@example.com', [ADMIN, RBAC_ADMIN]);
  });

  afterEach(async () => {
    await world.app.close();
    await world.photos.cleanup();
  });

  it('admin sets the email directly: the self letter is closed as admin_override (409 on confirm)', async () => {
    const { challengeId, code } = await startChange();

    const patched = await patchAs(admin, self.id, { email: 'admin-set@example.com' });
    expect(patched.statusCode).toBe(200);

    expect((await challengesOf(app, self.id))[0].consumed_reason).toBe('admin_override');
    const res = await postAs(
      app,
      `/users/${self.id}/email-change/confirm`,
      { challengeId, code },
      self,
    );
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'email_change_closed' });
    expect(await emailOf(app, self.id)).toBe('admin-set@example.com');
  });

  it('admin blocks the user: the open email change is closed as user_inactive', async () => {
    await startChange();

    const patched = await patchAs(admin, self.id, { status: 'blocked' });
    expect(patched.statusCode).toBe(200);

    expect((await challengesOf(app, self.id))[0].consumed_reason).toBe('user_inactive');
  });

  it('admin changes the email: a login code sent to the old address no longer works', async () => {
    const login = await startLogin();

    await patchAs(admin, self.id, { email: 'admin-set@example.com' });

    expect(await loginReasonOf(login.attemptId)).toBe('email_changed');
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login/confirm',
      payload: { attemptId: login.attemptId, code: login.code },
    });
    expect(res.statusCode).toBe(400);
  });

  it('a confirmed self change ends a login code sent to the old address', async () => {
    const change = await startChange();
    const login = await startLogin();

    const confirmed = await postAs(
      app,
      `/users/${self.id}/email-change/confirm`,
      { challengeId: change.challengeId, code: change.code },
      self,
    );
    expect(confirmed.statusCode).toBe(200);

    expect(await loginReasonOf(login.attemptId)).toBe('email_changed');
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login/confirm',
      payload: { attemptId: login.attemptId, code: login.code },
    });
    expect(res.statusCode).toBe(400);
  });

  it('a display name change closes nothing', async () => {
    await startChange();
    const login = await startLogin();

    await patchAs(admin, self.id, { displayName: 'Ada' });

    expect((await challengesOf(app, self.id))[0].consumed_reason).toBeNull();
    expect(await loginReasonOf(login.attemptId)).toBeNull();
  });
});
