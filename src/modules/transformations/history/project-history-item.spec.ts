import { TransformationStatus } from '../transformation-status.enum';
import { TransformationType } from '../transformation-type.enum';
import type { HistoryRow } from './history.types';
import { projectHistoryItem } from './project-history-item';

describe('projectHistoryItem', () => {
  // A column the SQL should not return must still not reach the response.
  const row = {
    id: '10000000-0000-4000-8000-000000000000',
    type: TransformationType.File,
    sourceFormat: 'csv',
    targetFormat: 'json',
    status: TransformationStatus.Success,
    inputSize: 10,
    outputSize: 20,
    durationMs: 5,
    errorCode: null,
    createdAt: new Date('2026-12-01T10:00:00.123Z'),
    createdAtText: '2026-12-01T10:00:00.123456Z',
    userId: 'somebody',
  } as HistoryRow;

  it('gives exactly the 13 fields, with constant storage fields', () => {
    expect(projectHistoryItem(row)).toStrictEqual({
      id: row.id,
      type: 'file',
      sourceFormat: 'csv',
      targetFormat: 'json',
      status: 'success',
      inputSize: 10,
      outputSize: 20,
      durationMs: 5,
      errorCode: null,
      createdAt: '2026-12-01T10:00:00.123Z',
      storageStatus: 'not_requested',
      hasStoredFile: false,
      fileExpiresAt: null,
    });
  });
});
