import { QueryFailedError } from 'typeorm';

import type { PolicyChangeRunner } from '@/modules/rbac/admin/common/policy-change.runner';

// Unit-test doubles for the admin RBAC services (src/modules/rbac/admin/*.service.spec.ts).

/** Runs the change inline: the transaction, lock and invariant are the runner's own spec. */
export const inlineRunner = (): PolicyChangeRunner =>
  ({ run: <T>(change: () => Promise<T>) => change() }) as unknown as PolicyChangeRunner;

export const pgError = (code: string, constraint: string): QueryFailedError =>
  new QueryFailedError('SQL', [], Object.assign(new Error('db error'), { code, constraint }));

export const repo = () => ({
  find: jest.fn(),
  findBy: jest.fn(),
  findOneBy: jest.fn(),
  existsBy: jest.fn(),
  countBy: jest.fn(),
  create: jest.fn((value: object) => value),
  save: jest.fn(),
  insert: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
});
