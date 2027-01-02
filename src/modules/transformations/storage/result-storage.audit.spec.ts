import { Logger } from '@nestjs/common';

import { ResultStorageAudit } from './result-storage.audit';
import type { DeleteReport, SaveReport } from './result-storage.types';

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

  it.each([
    ['deleted', 'log', 'transformation_file_deleted'],
    ['not_found', 'log', 'transformation_file_deleted'],
    ['retry', 'warn', 'transformation_file_delete_retry'],
  ] as const)('a deletion that ends in %s: level %s', (result, level, event) => {
    const report: DeleteReport = {
      ...ids,
      reason: 'user_deleted',
      size: 42,
      result,
      durationMs: 7,
    };

    audit.deleted(report);

    expect(spies[level]).toHaveBeenCalledWith(
      expect.objectContaining({ event, action: 'delete', ...report }),
    );
  });

  it('abandoned copies: how many', () => {
    audit.abandonedRemoved(2);

    expect(spies.warn).toHaveBeenCalledWith({
      message: 'Abandoned copies of results removed (2)',
      event: 'transformation_staging_abandoned_removed',
      count: 2,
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
