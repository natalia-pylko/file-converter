import { StorageStatus } from '../storage-status.enum';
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
    storageStatus: StorageStatus.NotRequested,
    fileUntil: null,
    storedFileKey: 'private-key',
  } as HistoryRow;
  const NOW = new Date('2026-12-24T10:00:00.000Z');

  it('gives exactly the 13 fields, no storage key among them', () => {
    expect(projectHistoryItem(row, NOW)).toStrictEqual({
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

  it.each<[string, StorageStatus, string | null, boolean]>([
    ['available, not expired', StorageStatus.Available, '2027-03-01T00:00:00.000Z', true],
    ['available, expired', StorageStatus.Available, '2026-12-24T10:00:00.000Z', false],
    ['pending', StorageStatus.Pending, null, false],
    ['error', StorageStatus.Error, null, false],
  ])('%s', (_case, storageStatus, until, hasStoredFile) => {
    const fileUntil = until === null ? null : new Date(until);

    const item = projectHistoryItem({ ...row, storageStatus, fileUntil }, NOW);

    expect(item).toMatchObject({ storageStatus, hasStoredFile, fileExpiresAt: until });
    expect(JSON.stringify(item)).not.toContain('private-key');
  });
});
