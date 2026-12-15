import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { AuthorizationPolicy } from '@/modules/authorization/authorization-policy';
import { RbacBootstrap } from '@/modules/rbac/bootstrap/rbac-bootstrap';
import { RbacPolicyRepository } from '@/modules/rbac/policy/rbac-policy.repository';

import { FakeMailService } from '../../../support/fake-mail.service';
import {
  confirm,
  ConfirmationRequired,
  confirmationRows,
  MutableRegistrationSettings,
  query,
  register,
  startApp,
  userStatus,
  valid,
} from './registration-test-kit';

const RBAC_TABLES = 'grant_actions, grants, permission_actions, permissions, user_roles, roles';

describe('Registration gives the `user` role on activation (e2e)', () => {
  let app: NestFastifyApplication;
  let mail: FakeMailService;
  let settings: MutableRegistrationSettings;

  const version = async (): Promise<number> =>
    Number(
      (await query<{ version: string }>(app, 'SELECT version FROM rbac_policy_state'))[0].version,
    );
  const rolesOf = async (email: string): Promise<string[]> =>
    (
      await query<{ name: string }>(
        app,
        `SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         JOIN users u ON u.id = ur.user_id WHERE u.email = $1`,
        [email],
      )
    ).map((row) => row.name);
  /** Course config only (no leftovers of other RBAC suites); `seed` false leaves it empty. */
  const resetRbacConfig = async (seed = true): Promise<void> => {
    await query(app, `TRUNCATE ${RBAC_TABLES} CASCADE`);
    if (seed) {
      await app.get(RbacBootstrap).seedInTransaction();
    }
  };

  beforeEach(async () => {
    ({ app, mail, settings } = await startApp(ConfirmationMethod.Otp));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  it('confirmation off: the new active user has `user` at once, version + 1', async () => {
    await resetRbacConfig();
    settings.confirmationEnabled = false;
    const before = await version();

    const res = await register(app);

    expect(res.statusCode).toBe(201);
    expect(await rolesOf(valid.email)).toEqual(['user']);
    expect(await version()).toBe(before + 1);
    const userId = res.json<{ id: string }>().id;
    // No restart: the next decision reloads the snapshot by the new version.
    expect((await app.get(AuthorizationPolicy).authorize(userId, 'users', 'read')).allowed).toBe(
      true,
    );
  });

  it('confirmation on: pending gets nothing; confirm gives `user`', async () => {
    await resetRbacConfig();
    const { attemptId } = (await register(app)).json<ConfirmationRequired>();
    expect(await rolesOf(valid.email)).toEqual([]);
    const before = await version();

    const res = await confirm(app, { attemptId, code: mail.lastOtp() });

    expect(res.statusCode).toBe(200);
    expect(await rolesOf(valid.email)).toEqual(['user']);
    expect(await version()).toBe(before + 1);
  });

  it('a failing role assignment rolls the registration back; version unchanged', async () => {
    await resetRbacConfig();
    settings.confirmationEnabled = false;
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest
      .spyOn(RbacPolicyRepository.prototype, 'assignRole')
      .mockRejectedValue(new Error('db down'));
    const before = await version();

    const res = await register(app);

    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    expect(await query(app, 'SELECT 1 FROM users WHERE email = $1', [valid.email])).toEqual([]);
    expect(await version()).toBe(before);
  });

  it('confirm: a failing role assignment keeps the user pending and the attempt reusable', async () => {
    await resetRbacConfig();
    const { attemptId } = (await register(app)).json<ConfirmationRequired>();
    const code = mail.lastOtp();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const failing = jest
      .spyOn(RbacPolicyRepository.prototype, 'assignRole')
      .mockRejectedValue(new Error('db down'));
    const before = await version();

    const res = await confirm(app, { attemptId, code });

    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    expect(await userStatus(app)).toBe('pending');
    const [row] = await confirmationRows(app);
    expect(row.used_at).toBeNull();
    expect(await version()).toBe(before);

    failing.mockRestore();
    expect((await confirm(app, { attemptId, code })).statusCode).toBe(200);
    expect(await rolesOf(valid.email)).toEqual(['user']);
  });

  it('no `user` role yet (config empty) → registration succeeds, warn, no roles', async () => {
    await resetRbacConfig(false);
    settings.confirmationEnabled = false;
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    const res = await register(app);

    expect(res.statusCode).toBe(201);
    expect(await rolesOf(valid.email)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'rbac_default_role_missing' }),
    );
  });
});
