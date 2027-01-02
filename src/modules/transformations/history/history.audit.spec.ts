import { Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import type { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { UserNotFoundException } from '../../users/users.exceptions';
import { TransformationStatus } from '../transformation-status.enum';

import { HistoryAudit } from './history.audit';
import { HistoryRateLimitedException, InvalidHistoryCursorException } from './history.exceptions';
import type { HistoryRequest } from './history.types';

const request: HistoryRequest = {
  actorUserId: 'u1',
  scope: 'self',
  input: {
    query: {
      limit: 20,
      type: null,
      sourceFormat: 'csv',
      targetFormat: null,
      status: TransformationStatus.Error,
      createdAtFrom: null,
      createdAtTo: null,
    },
    cursor: 'private-cursor',
  },
};
const logged = {
  actorUserId: 'u1',
  scope: 'self',
  filters: ['sourceFormat', 'status'],
  limit: 20,
  hasCursor: true,
  durationMs: 7,
};
const queryError = (code: string) =>
  new QueryFailedError(
    'SELECT private',
    ['private'],
    Object.assign(new Error('private'), { code }),
  );

describe('HistoryAudit', () => {
  const config = { get: (key: string) => (key === 'POSTGRES_HOST' ? 'db' : 5432) };
  const audit = new HistoryAudit(new DatabaseOutageCheck(config as unknown as ConfigService));
  const failed = (error: unknown) => audit.failed({ ...request, durationMs: 7 }, error);
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    const written = JSON.stringify(
      [log, warn, error].flatMap((spy) => spy.mock.calls as unknown[]),
    );
    expect(written).not.toContain('private');
    jest.restoreAllMocks();
  });

  it('a page: who, which filters, how many rows, how long', () => {
    audit.listed({ ...request, itemCount: 20, hasNext: true, durationMs: 7 });

    expect(log).toHaveBeenCalledWith({
      message: 'Transformation history listed',
      event: 'transformations_history_listed',
      result: 'ok',
      ...logged,
      itemCount: 20,
      hasNext: true,
    });
  });

  it('an administrator page names the target', () => {
    audit.listed({
      ...request,
      scope: 'admin',
      targetUserId: 'u2',
      itemCount: 0,
      hasNext: false,
      durationMs: 1,
    });

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'admin', targetUserId: 'u2' }),
    );
  });

  it('a refused cursor: the cause the client does not get', () => {
    failed(new InvalidHistoryCursorException('query_mismatch'));

    expect(warn).toHaveBeenCalledWith({
      message: 'History cursor refused (query_mismatch)',
      event: 'transformations_history_invalid_cursor',
      result: 'invalid_cursor',
      problem: 'query_mismatch',
      ...logged,
    });
  });

  it.each([
    [new HistoryRateLimitedException(5), 'transformations_history_rate_limited', 'rate_limited'],
    [new UserNotFoundException(), 'transformations_history_target_not_found', 'not_found'],
  ])('a refusal: %s', (refusal, event, result) => {
    failed(refusal);

    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event, result, ...logged }));
  });

  it.each([
    ['timeout', '57014'],
    ['database', 'ECONNREFUSED'],
  ])('an outage has its category: %s', (category, code) => {
    failed(queryError(code));

    expect(error).toHaveBeenCalledWith({
      message: `Transformation history unavailable (${category})`,
      event: 'transformations_history_unavailable',
      result: 'unavailable',
      category,
      ...logged,
    });
  });

  it('retention: how many rows went and how long it took', () => {
    audit.retentionDeleted(507, 12);

    expect(log).toHaveBeenCalledWith({
      message: 'Old transformations deleted (507)',
      event: 'transformations_retention_deleted',
      result: 'ok',
      count: 507,
      durationMs: 12,
    });
  });

  it('a failed retention run: the error code only', () => {
    audit.retentionFailed('ECONNREFUSED');

    expect(error).toHaveBeenCalledWith({
      message: 'Transformation retention failed',
      event: 'transformations_retention_failed',
      result: 'error',
      errorCode: 'ECONNREFUSED',
    });
  });

  it('leaves any other error to HttpExceptionFilter', () => {
    failed(new Error('private'));

    expect([log, warn, error].every((spy) => spy.mock.calls.length === 0)).toBe(true);
  });
});
