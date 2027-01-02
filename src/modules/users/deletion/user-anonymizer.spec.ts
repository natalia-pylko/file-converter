import { AccountChallenges } from '@/modules/auth/account-challenges';
import { EmailConfirmationsService } from '@/modules/auth/registration/email-confirmation/email-confirmations.service';
import { UserAccessRevoker } from '@/modules/rbac/policy/user-access.revoker';

import { EmailChangeChallengeRevoker } from '../email-change/challenge/email-change-challenge.revoker';
import { UserStatus } from '../user-status.enum';
import { UsersService } from '../users.service';
import { DeletionChallengeRevoker } from './challenge/deletion-challenge.revoker';
import { DeletionJobStatus } from './job/deletion-job-status.enum';
import { DeletionJobsRepository } from './job/deletion-jobs.repository';
import { UserAnonymizer } from './user-anonymizer';

// Unit tests have no transactional context; the locks and the rollback are proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

describe('UserAnonymizer', () => {
  const userId = '0b7c5d1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e';
  const jobId = 'a'.repeat(32);
  const tombstone = `deleted.${'b'.repeat(32)}@example.invalid`;
  const lease = new Date('2026-01-01T00:05:00.123Z');

  const calls: string[] = [];
  const record = (name: string) => () => {
    calls.push(name);
    return Promise.resolve();
  };
  const users = {
    findStatusByIdWithLock: jest.fn(),
    findPhotoRefById: jest.fn(),
    anonymize: jest.fn(),
  };
  const confirmations = { findByUserIdWithLock: jest.fn() };
  const access = { lockPolicy: jest.fn(), removeLeftovers: jest.fn() };
  const accountChallenges = { deleteAll: jest.fn() };
  const emailChanges = { deleteAll: jest.fn() };
  const deletionChallenges = { deleteAll: jest.fn() };
  const jobs = { findById: jest.fn(), findByIdWithLock: jest.fn(), markSucceeded: jest.fn() };
  const anonymizer = new UserAnonymizer(
    users as unknown as UsersService,
    confirmations as unknown as EmailConfirmationsService,
    access as unknown as UserAccessRevoker,
    accountChallenges as unknown as AccountChallenges,
    emailChanges as unknown as EmailChangeChallengeRevoker,
    deletionChallenges as unknown as DeletionChallengeRevoker,
    jobs as unknown as DeletionJobsRepository,
  );

  const writes = () => calls.filter((call) => !call.startsWith('lock'));

  const given = (
    status: DeletionJobStatus,
    userStatus: UserStatus | null,
    { leaseUntil = lease as Date | null, photoKey = null as string | null } = {},
  ) => {
    const job = { id: jobId, userId, status, leaseUntil, tombstoneEmail: tombstone };
    // The unlocked read is stale on purpose: only the locked row may decide.
    jobs.findById.mockResolvedValue({
      ...job,
      status: DeletionJobStatus.Running,
      leaseUntil: lease,
    });
    jobs.findByIdWithLock.mockImplementation(async () => {
      await record('lock:job')();
      return job;
    });
    users.findStatusByIdWithLock.mockImplementation(async () => {
      await record('lock:user')();
      return userStatus && { id: userId, status: userStatus };
    });
    users.findPhotoRefById.mockResolvedValue({ id: userId, status: userStatus, photoKey });
  };

  beforeEach(() => {
    jest.resetAllMocks();
    calls.length = 0;
    confirmations.findByUserIdWithLock.mockImplementation(record('lock:confirmation'));
    access.lockPolicy.mockImplementation(record('lock:policy'));
    access.removeLeftovers.mockImplementation(record('roles'));
    accountChallenges.deleteAll.mockImplementation(record('account-challenges'));
    emailChanges.deleteAll.mockImplementation(record('email-changes'));
    deletionChallenges.deleteAll.mockImplementation(record('deletion-challenges'));
    users.anonymize.mockImplementation(record('anonymize'));
    jobs.markSucceeded.mockImplementation(record('succeeded'));
  });

  it('done: locks in order, deletes the rest, anonymizes, then closes the job', async () => {
    given(DeletionJobStatus.Running, UserStatus.Deleting);

    // An equal time in another Date object is the same lease.
    await expect(anonymizer.finalize(jobId, new Date(lease.getTime()))).resolves.toBe('done');

    expect(calls).toEqual([
      'lock:confirmation',
      'lock:policy',
      'lock:user',
      'lock:job',
      'account-challenges',
      'email-changes',
      'deletion-challenges',
      'roles',
      'anonymize',
      'succeeded',
    ]);
    expect(users.anonymize).toHaveBeenCalledWith(userId, tombstone);
    expect(jobs.markSucceeded).toHaveBeenCalledWith(jobId, expect.any(Date));
  });

  it.each([
    ['already_done', DeletionJobStatus.Succeeded, UserStatus.Deleted, {}],
    ['lease_lost', DeletionJobStatus.Queued, UserStatus.Deleting, { leaseUntil: null }],
    ['lease_lost', DeletionJobStatus.Failed, UserStatus.Deleting, { leaseUntil: null }],
    ['lease_lost', DeletionJobStatus.Succeeded, UserStatus.Deleting, { leaseUntil: null }],
    [
      'lease_lost',
      DeletionJobStatus.Running,
      UserStatus.Deleting,
      { leaseUntil: new Date(lease.getTime() + 1) },
    ],
    ['photo_present', DeletionJobStatus.Running, UserStatus.Deleting, { photoKey: 'key' }],
  ] as const)('%s (job %s, user %s): writes nothing', async (outcome, job, user, extra) => {
    given(job, user, extra);

    await expect(anonymizer.finalize(jobId, lease)).resolves.toBe(outcome);

    expect(writes()).toEqual([]);
  });

  it.each([UserStatus.Active, UserStatus.Blocked, UserStatus.Pending, UserStatus.Deleted])(
    'a running job of a %s user is an error: writes nothing',
    async (status) => {
      given(DeletionJobStatus.Running, status);

      await expect(anonymizer.finalize(jobId, lease)).rejects.toThrow('not being deleted');

      expect(writes()).toEqual([]);
    },
  );

  it('a missing user row is an error: writes nothing', async () => {
    given(DeletionJobStatus.Running, null);

    await expect(anonymizer.finalize(jobId, lease)).rejects.toThrow('without a user');

    expect(writes()).toEqual([]);
  });

  it('an unreadable photo ref is an error, not "no photo": writes nothing', async () => {
    given(DeletionJobStatus.Running, UserStatus.Deleting);
    users.findPhotoRefById.mockResolvedValue(null);

    await expect(anonymizer.finalize(jobId, lease)).rejects.toThrow('without a user');

    expect(writes()).toEqual([]);
  });

  it('an unknown job is an error: writes nothing', async () => {
    jobs.findById.mockResolvedValue(null);

    await expect(anonymizer.finalize(jobId, lease)).rejects.toThrow('not found');

    expect(writes()).toEqual([]);
  });
});
