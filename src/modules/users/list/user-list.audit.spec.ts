import { Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import type { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';

import { UserStatus } from '../user-status.enum';
import { UserListAudit } from './user-list.audit';
import { InvalidCursorException, UserListRateLimitedException } from './user-list.exceptions';
import type { UserListInput } from './user-list.types';

const input: UserListInput = {
  query: {
    limit: 20,
    sort: 'createdAt',
    order: 'desc',
    status: UserStatus.Blocked,
    search: { by: 'email', q: 'private@example' },
  },
  cursor: 'private-cursor',
};
const request = {
  actorUserId: 'u1',
  operation: 'UserListController.list',
  limit: 20,
  sort: 'createdAt',
  order: 'desc',
  searchBy: 'email',
  hasStatus: true,
  hasCursor: true,
};
const queryError = (code: string) =>
  new QueryFailedError(
    'SELECT private',
    ['private'],
    Object.assign(new Error('private'), { code }),
  );

describe('UserListAudit', () => {
  const config = { get: (key: string) => (key === 'POSTGRES_HOST' ? 'db' : 5432) };
  const audit = new UserListAudit(new DatabaseOutageCheck(config as unknown as ConfigService));
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    const logged = JSON.stringify([log, warn, error].flatMap((spy) => spy.mock.calls as unknown[]));
    expect(logged).not.toContain('private');
    jest.restoreAllMocks();
  });

  it('a page: who, which parameters, how many rows, how long', () => {
    audit.listed('u1', input, { itemCount: 20, hasNext: true, durationMs: 7 });

    expect(log).toHaveBeenCalledWith({
      message: 'Users listed',
      event: 'users_listed',
      result: 'ok',
      ...request,
      itemCount: 20,
      hasNext: true,
      durationMs: 7,
    });
  });

  it('no search, no status, first page', () => {
    audit.listed(
      'u1',
      { query: { ...input.query, search: null, status: null }, cursor: null },
      { itemCount: 0, hasNext: false, durationMs: 1 },
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ searchBy: null, hasStatus: false, hasCursor: false }),
    );
  });

  it('a refused cursor: the cause the client does not get', () => {
    audit.failed('u1', input, new InvalidCursorException('query_mismatch'));

    expect(warn).toHaveBeenCalledWith({
      message: 'User list cursor refused (query_mismatch)',
      event: 'users_list_invalid_cursor',
      result: 'invalid_cursor',
      problem: 'query_mismatch',
      ...request,
    });
  });

  it('the per-user limit', () => {
    audit.failed('u1', input, new UserListRateLimitedException(5));
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'users_list_rate_limited', ...request }),
    );
  });

  it.each([
    ['timeout', '57014'],
    ['database', 'ECONNREFUSED'],
  ])('an outage has its category: %s', (category, code) => {
    audit.failed('u1', input, queryError(code));
    expect(error).toHaveBeenCalledWith({
      message: `User list unavailable (${category})`,
      event: 'users_list_unavailable',
      result: 'unavailable',
      category,
      ...request,
    });
  });

  it('leaves any other error to HttpExceptionFilter', () => {
    audit.failed('u1', input, new Error('private'));
    expect([log, warn, error].every((spy) => spy.mock.calls.length === 0)).toBe(true);
  });

  it('a slow query is a warning with its duration', () => {
    audit.slowQuery('u1', input, 812);
    expect(warn).toHaveBeenCalledWith({
      message: 'User list query is slow (812 ms)',
      event: 'users_list_slow_query',
      result: 'slow',
      queryMs: 812,
      ...request,
    });
  });
});
