import { Logger } from '@nestjs/common';

import { ResultStorageAudit } from './result-storage.audit';
import type { SaveReport } from './result-storage.types';

const ids = { userId: 'u1', transformationId: 't1' };

describe('ResultStorageAudit', () => {
  const audit = new ResultStorageAudit();
  const spies = {} as Record<'log' | 'warn' | 'error', jest.SpyInstance>;

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      spies[level] = jest.spyOn(Logger.prototype, level).mockImplementation();
    }
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['available', 'log', 'transformation_file_saved'],
    ['retry', 'warn', 'transformation_file_save_retry'],
    ['error', 'error', 'transformation_file_save_failed'],
  ] as const)('a write that ends in %s: level %s', (result, level, event) => {
    const report: SaveReport = { ...ids, size: 42, result, durationMs: 7 };

    audit.saved(report);

    expect(spies[level]).toHaveBeenCalledWith(
      expect.objectContaining({ event, action: 'save', ...report }),
    );
  });

  it('a deletion says why', () => {
    audit.deleted({ reason: 'user_deleted', userId: 'u1', count: 3 });

    expect(spies.log).toHaveBeenCalledWith({
      message: 'Stored results deleted',
      event: 'transformation_file_deleted',
      action: 'delete',
      reason: 'user_deleted',
      userId: 'u1',
      count: 3,
    });
  });

  it('an expired file that could not be deleted is a warning: the next run tries again', () => {
    audit.deleteRetried({ ...ids, errorCode: 'EACCES' });

    expect(spies.warn).toHaveBeenCalledWith({
      message: 'Expired result not deleted yet',
      event: 'transformation_file_delete_retry',
      action: 'delete',
      ...ids,
      errorCode: 'EACCES',
    });
  });

  it('a failed run: the error code only', () => {
    audit.tickFailed('ECONNREFUSED');

    expect(spies.error).toHaveBeenCalledWith({
      message: 'The background save of results failed: ECONNREFUSED',
      event: 'transformation_file_save_tick_failed',
      errorCode: 'ECONNREFUSED',
    });
  });
});
