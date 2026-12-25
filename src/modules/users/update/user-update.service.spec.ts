import { Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { LoginChallengeRevoker } from '@/modules/auth/login/confirmation/challenge/login-challenge.revoker';
import { PolicyChangeRunner } from '@/modules/rbac/admin/common/policy-change.runner';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';

import { UsersSettings } from '../common/users-settings';
import { DeletionChallengeRevoker } from '../deletion/challenge/deletion-challenge.revoker';
import { EmailChangeChallengeRevoker } from '../email-change/challenge/email-change-challenge.revoker';
import { UserStatus } from '../user-status.enum';
import {
  EmailTakenException,
  UserNotEditableException,
  UserNotFoundException,
} from '../users.exceptions';
import { UsersService } from '../users.service';
import { ProfileRow } from '../users.types';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserUpdateAudit } from './user-update.audit';
import { UserUpdateService } from './user-update.service';

// Unit tests have no transactional context; the real rollback and locks are proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

describe('UserUpdateService', () => {
  const id = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const ctx = {
    actorUserId: 'admin-1',
    operation: 'UserUpdateController.update',
    kind: 'foreign' as const,
  };
  const base: ProfileRow = {
    id,
    email: 'user@example.com',
    displayName: 'Ada',
    photoKey: null,
    status: UserStatus.Active,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  };
  const users = { findProfileByIdWithLock: jest.fn(), applyProfileChanges: jest.fn() };
  const runner = { run: jest.fn() };
  const loginChallenges = { revokeForInactiveUser: jest.fn(), revokeForEmailChange: jest.fn() };
  const emailChanges = { revokeForAdminOverride: jest.fn(), revokeForInactiveUser: jest.fn() };
  const deletionChallenges = { revokeForInactiveUser: jest.fn(), revokeForEmailChange: jest.fn() };
  const audit = {
    updated: jest.fn(),
    unchanged: jest.fn(),
    statusChanged: jest.fn(),
    rejected: jest.fn(),
    unavailable: jest.fn(),
  };
  const config = { get: jest.fn((key: string) => (key === 'POSTGRES_PORT' ? 5432 : 'localhost')) };
  const service = new UserUpdateService(
    users as unknown as UsersService,
    runner as unknown as PolicyChangeRunner,
    loginChallenges as unknown as LoginChallengeRevoker,
    emailChanges as unknown as EmailChangeChallengeRevoker,
    deletionChallenges as unknown as DeletionChallengeRevoker,
    { publicApiBaseUrl: 'https://api.test' } as UsersSettings,
    audit as unknown as UserUpdateAudit,
    new DatabaseOutageCheck(config as unknown as ConfigService),
  );

  const body = (fields: Partial<UpdateUserDto>) => fields as UpdateUserDto;

  /** The row before the write, then the row the database returns after it. */
  const rows = (before: ProfileRow, after: ProfileRow = before) =>
    users.findProfileByIdWithLock.mockResolvedValueOnce(before).mockResolvedValueOnce(after);

  beforeEach(() => {
    // reset, not clear: queued mockResolvedValueOnce values must not leak into the next test.
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    runner.run.mockImplementation((change: () => Promise<unknown>) => change());
  });

  afterEach(() => jest.restoreAllMocks());

  it('writes only the fields that differ and answers the safe profile from the new row', async () => {
    const after = { ...base, displayName: 'Grace', updatedAt: new Date('2026-03-01T00:00:00Z') };
    rows(base, after);

    const profile = await service.update(
      id,
      body({ displayName: 'Grace', email: base.email }),
      ctx,
    );

    expect(users.applyProfileChanges).toHaveBeenCalledWith(id, { displayName: 'Grace' });
    expect(profile).toMatchObject({ displayName: 'Grace', updatedAt: after.updatedAt });
    expect(Object.keys(profile)).toHaveLength(7);
    expect(audit.updated).toHaveBeenCalledWith(
      expect.objectContaining({ fields: ['displayName'], targetUserId: id }),
    );
  });

  it('everything already matches: no UPDATE, updatedAt kept, logged as unchanged', async () => {
    rows(base);

    const profile = await service.update(
      id,
      body({ displayName: 'Ada', email: 'user@example.com', status: UserStatus.Active }),
      ctx,
    );

    expect(users.applyProfileChanges).not.toHaveBeenCalled();
    expect(profile.updatedAt).toBe(base.updatedAt);
    expect(audit.unchanged).toHaveBeenCalled();
  });

  it('null clears the display name', async () => {
    rows(base, { ...base, displayName: null });

    await service.update(id, body({ displayName: null }), ctx);

    expect(users.applyProfileChanges).toHaveBeenCalledWith(id, { displayName: null });
  });

  it('missing user: 404, logged as not_found, nothing written', async () => {
    users.findProfileByIdWithLock.mockResolvedValueOnce(null);

    await expect(service.update(id, body({ displayName: 'X' }), ctx)).rejects.toBeInstanceOf(
      UserNotFoundException,
    );
    expect(users.applyProfileChanges).not.toHaveBeenCalled();
    expect(audit.rejected).toHaveBeenCalledWith(
      'not_found',
      expect.objectContaining({ targetUserId: id }),
    );
  });

  it.each([UserStatus.Pending, UserStatus.Deleting, UserStatus.Deleted])(
    'target %s: 409, nothing written',
    async (status) => {
      users.findProfileByIdWithLock.mockResolvedValueOnce({ ...base, status });

      await expect(service.update(id, body({ displayName: 'X' }), ctx)).rejects.toBeInstanceOf(
        UserNotEditableException,
      );
      expect(users.applyProfileChanges).not.toHaveBeenCalled();
      expect(audit.rejected).toHaveBeenCalledWith('not_editable', expect.anything());
    },
  );

  it('a blocked target can still be edited (and unblocked)', async () => {
    rows({ ...base, status: UserStatus.Blocked }, base);

    await service.update(id, body({ status: UserStatus.Active }), ctx);

    expect(users.applyProfileChanges).toHaveBeenCalledWith(id, { status: UserStatus.Active });
    expect(runner.run).not.toHaveBeenCalled();
    expect(loginChallenges.revokeForInactiveUser).not.toHaveBeenCalled();
    expect(audit.statusChanged).toHaveBeenCalledWith(
      UserStatus.Blocked,
      UserStatus.Active,
      expect.anything(),
    );
  });

  it('blocking runs inside the policy runner and ends the open login attempt', async () => {
    const order: string[] = [];
    runner.run.mockImplementation(async (change: () => Promise<unknown>) => {
      order.push('policy lock');
      const result = await change();
      order.push('last-manager check');
      return result;
    });
    users.applyProfileChanges.mockImplementation(() => order.push('update'));
    loginChallenges.revokeForInactiveUser.mockImplementation(() => order.push('revoke login'));
    emailChanges.revokeForInactiveUser.mockImplementation(() => order.push('revoke email change'));
    deletionChallenges.revokeForInactiveUser.mockImplementation(() =>
      order.push('revoke deletion'),
    );
    rows(base, { ...base, status: UserStatus.Blocked });

    await service.update(id, body({ status: UserStatus.Blocked }), ctx);

    expect(order).toEqual([
      'policy lock',
      'update',
      'revoke login',
      'revoke email change',
      'revoke deletion',
      'last-manager check',
    ]);
    expect(emailChanges.revokeForAdminOverride).not.toHaveBeenCalled();
    expect(audit.statusChanged).toHaveBeenCalledWith(
      UserStatus.Active,
      UserStatus.Blocked,
      expect.anything(),
    );
  });

  it('blocking an already blocked user changes nothing and revokes nothing', async () => {
    rows({ ...base, status: UserStatus.Blocked });

    await service.update(id, body({ status: UserStatus.Blocked }), ctx);

    expect(users.applyProfileChanges).not.toHaveBeenCalled();
    expect(loginChallenges.revokeForInactiveUser).not.toHaveBeenCalled();
    expect(audit.statusChanged).not.toHaveBeenCalled();
  });

  it('other changes do not take the policy lock', async () => {
    rows(base, { ...base, email: 'new@example.com' });

    await service.update(id, body({ email: 'new@example.com' }), ctx);

    expect(runner.run).not.toHaveBeenCalled();
    expect(loginChallenges.revokeForInactiveUser).not.toHaveBeenCalled();
  });

  it('a direct email change closes the open email change as admin_override and the login code', async () => {
    const order: string[] = [];
    users.applyProfileChanges.mockImplementation(() => order.push('update'));
    emailChanges.revokeForAdminOverride.mockImplementation(() => order.push('admin_override'));
    loginChallenges.revokeForEmailChange.mockImplementation(() => order.push('email_changed'));
    rows(base, { ...base, email: 'new@example.com' });

    await service.update(id, body({ email: 'new@example.com' }), ctx);

    expect(order).toEqual(['update', 'admin_override', 'email_changed']);
    expect(emailChanges.revokeForAdminOverride).toHaveBeenCalledWith(id);
    expect(loginChallenges.revokeForEmailChange).toHaveBeenCalledWith(id);
    expect(emailChanges.revokeForInactiveUser).not.toHaveBeenCalled();
  });

  it('a direct email change closes the deletion code sent to the old address', async () => {
    rows(base, { ...base, email: 'new@example.com' });

    await service.update(id, body({ email: 'new@example.com' }), ctx);

    expect(deletionChallenges.revokeForEmailChange).toHaveBeenCalledWith(id);
    expect(deletionChallenges.revokeForInactiveUser).not.toHaveBeenCalled();
  });

  it('the same email (no-op) or a display name change revokes nothing', async () => {
    rows(base);
    await service.update(id, body({ email: base.email }), ctx);
    rows(base, { ...base, displayName: 'Grace' });
    await service.update(id, body({ displayName: 'Grace' }), ctx);

    expect(emailChanges.revokeForAdminOverride).not.toHaveBeenCalled();
    expect(loginChallenges.revokeForEmailChange).not.toHaveBeenCalled();
    expect(deletionChallenges.revokeForEmailChange).not.toHaveBeenCalled();
  });

  it('the last RBAC admin: 409 from the runner is logged as last_manager', async () => {
    runner.run.mockRejectedValue(new LastRbacManagerException());

    await expect(
      service.update(id, body({ status: UserStatus.Blocked }), ctx),
    ).rejects.toBeInstanceOf(LastRbacManagerException);
    expect(audit.rejected).toHaveBeenCalledWith('last_manager', expect.anything());
    expect(audit.updated).not.toHaveBeenCalled();
  });

  it('a taken email: 409, logged as email_taken', async () => {
    users.findProfileByIdWithLock.mockResolvedValueOnce(base);
    users.applyProfileChanges.mockRejectedValue(new EmailTakenException());

    await expect(
      service.update(id, body({ email: 'taken@example.com' }), ctx),
    ).rejects.toBeInstanceOf(EmailTakenException);
    expect(audit.rejected).toHaveBeenCalledWith('email_taken', expect.anything());
  });

  it('logs carry field names, never the values', async () => {
    rows(base, { ...base, email: 'secret@example.com', displayName: 'Secret Name' });

    await service.update(
      id,
      body({ email: 'secret@example.com', displayName: 'Secret Name' }),
      ctx,
    );

    const logged = JSON.stringify([audit.updated.mock.calls, audit.rejected.mock.calls]);
    expect(logged).toContain('email');
    expect(logged).not.toContain('secret@example.com');
    expect(logged).not.toContain('Secret Name');
  });

  it('an unexpected error passes through and is not logged as a rejection', async () => {
    const failure = new Error('boom');
    users.findProfileByIdWithLock.mockRejectedValueOnce(failure);

    await expect(service.update(id, body({ displayName: 'X' }), ctx)).rejects.toBe(failure);
    expect(audit.rejected).not.toHaveBeenCalled();
  });
});
