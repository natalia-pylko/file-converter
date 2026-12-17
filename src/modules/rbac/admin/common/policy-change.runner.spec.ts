import { Logger } from '@nestjs/common';

import { RbacAudit } from '../../rbac-audit';
import { RbacPolicyRepository } from '../../policy/rbac-policy.repository';
import { PolicyChangeRunner } from './policy-change.runner';
import { LastRbacManagerException } from './rbac-admin.exceptions';

// Unit tests have no transactional context; the real rollback is proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

describe('PolicyChangeRunner', () => {
  let calls: string[];
  let repository: Record<string, jest.Mock>;
  let runner: PolicyChangeRunner;

  const tracked = (name: string, value: unknown) =>
    jest.fn(() => {
      calls.push(name);
      return Promise.resolve(value);
    });

  const given = (hasManager: boolean) => {
    repository = {
      lockState: tracked('lockState', 4),
      hasActiveRbacManager: tracked('hasActiveRbacManager', hasManager),
      bumpVersion: tracked('bumpVersion', 5),
    };
    runner = new PolicyChangeRunner(repository as unknown as RbacPolicyRepository, new RbacAudit());
  };

  beforeEach(() => {
    calls = [];
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('lock → change → invariant → bump; returns the change result', async () => {
    given(true);

    const result = await runner.run(() => {
      calls.push('change');
      return Promise.resolve('done');
    });

    expect(result).toBe('done');
    expect(calls).toEqual(['lockState', 'change', 'hasActiveRbacManager', 'bumpVersion']);
  });

  it('no active rbac@manage holder after the change → 409, no version bump', async () => {
    given(false);

    await expect(runner.run(() => Promise.resolve())).rejects.toBeInstanceOf(
      LastRbacManagerException,
    );
    expect(repository.bumpVersion).not.toHaveBeenCalled();
  });

  it('a failing change stops before the invariant and the bump', async () => {
    given(true);

    await expect(runner.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(calls).toEqual(['lockState']);
  });
});
