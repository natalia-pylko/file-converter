import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';

import { UserDataCoverageCheck } from './user-data-coverage.check';
import { UserDataErasers } from './user-data-erasers';

const to = (tableName: string) => ({ tableName });
const withForeignKey = (tableName: string, target: string) => ({
  tableName,
  foreignKeys: [{ referencedEntityMetadata: to(target) }],
  relations: [],
});
/** A relation declared without a database constraint. */
const withRelation = (tableName: string, relation: Record<string, boolean>) => ({
  tableName,
  foreignKeys: [],
  relations: [{ inverseEntityMetadata: to('users'), ...relation }],
});

const METADATAS = [
  withForeignKey('users', 'users'),
  withForeignKey('user_roles', 'users'),
  withForeignKey('avatars', 'users'),
  withForeignKey('grants', 'roles'),
  withRelation('notes', { isManyToOne: true }),
  withRelation('settings', { isOneToOneOwner: true }),
  // The other side of a relation holds no user id.
  withRelation('groups', { isManyToOne: false, isOneToOneOwner: false }),
];

describe('UserDataCoverageCheck', () => {
  let erasers: UserDataErasers;
  let error: jest.SpyInstance;

  const run = () => {
    const check = new UserDataCoverageCheck(
      { entityMetadatas: METADATAS } as unknown as DataSource,
      erasers,
    );
    check.onApplicationBootstrap();
    return check;
  };

  beforeEach(() => {
    erasers = new UserDataErasers();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('reports every table linked to users that nothing covers, and logs their names', () => {
    erasers.markCovered(['user_roles']);

    expect(run().tablesWithoutEraser()).toEqual(['avatars', 'notes', 'settings']);
    expect(error).toHaveBeenCalledWith({
      message: 'User data without an eraser: avatars, notes, settings',
      event: 'user_data_uncovered',
      tables: ['avatars', 'notes', 'settings'],
    });
  });

  it('has no problems when erasers and covered tables hold everything', () => {
    erasers.register({
      name: 'files',
      tables: ['avatars', 'notes'],
      eraseUserData: () => Promise.resolve({ status: 'succeeded' }),
    });
    erasers.markCovered(['user_roles', 'settings']);

    expect(run().tablesWithoutEraser()).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });
});
