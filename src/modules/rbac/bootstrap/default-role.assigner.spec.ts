import { Logger } from '@nestjs/common';

import { DefaultRoleAssigner } from './default-role.assigner';
import { RbacAudit } from '../rbac-audit';
import { RbacPolicyRepository } from '../policy/rbac-policy.repository';

// Unit tests have no transactional context; MANDATORY is proven in e2e.
jest.mock('typeorm-transactional', () => ({
  ...jest.requireActual<object>('typeorm-transactional'),
  Transactional: () => (_target: unknown, _key: string, descriptor: PropertyDescriptor) =>
    descriptor,
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';

describe('DefaultRoleAssigner', () => {
  let calls: string[];
  let repository: Record<string, jest.Mock>;
  let assigner: DefaultRoleAssigner;
  let warn: jest.SpyInstance;
  let log: jest.SpyInstance;

  const tracked = (name: string, value: unknown) =>
    jest.fn(() => {
      calls.push(name);
      return Promise.resolve(value);
    });

  const given = ({ inserted, hasRole }: { inserted: boolean; hasRole: boolean }) => {
    repository = {
      lockState: tracked('lockState', 1),
      assignRole: tracked('assignRole', inserted),
      bumpVersion: tracked('bumpVersion', 2),
      hasRole: tracked('hasRole', hasRole),
    };
    assigner = new DefaultRoleAssigner(
      repository as unknown as RbacPolicyRepository,
      new RbacAudit(),
    );
  };

  beforeEach(() => {
    calls = [];
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('inserted → lock first, then the role, then version + 1', async () => {
    given({ inserted: true, hasRole: true });

    await assigner.assign(USER_ID);

    expect(calls).toEqual(['lockState', 'assignRole', 'bumpVersion']);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'rbac_policy_version_changed',
        version: 2,
        cause: 'default_role',
      }),
    );
    expect(repository.assignRole).toHaveBeenCalledWith(USER_ID, 'user');
    expect(warn).not.toHaveBeenCalled();
  });

  it('already has the role → no version change, no warn', async () => {
    given({ inserted: false, hasRole: true });

    await assigner.assign(USER_ID);

    expect(calls).toEqual(['lockState', 'assignRole', 'hasRole']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('the role is missing → warn with userId only, no version change', async () => {
    given({ inserted: false, hasRole: false });

    await assigner.assign(USER_ID);

    expect(repository.bumpVersion).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'rbac_default_role_missing', userId: USER_ID }),
    );
  });

  it('lockPolicy locks the version row and writes nothing', async () => {
    given({ inserted: true, hasRole: true });

    await assigner.lockPolicy();

    expect(calls).toEqual(['lockState']);
  });
});
