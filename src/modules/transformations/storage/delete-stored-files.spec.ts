import { StorageStatus } from '../storage-status.enum';
import { deleteStoredFiles, removeStagedCopies } from './delete-stored-files';
import type { ResultStaging } from './result-staging';
import type { ResultStorage } from './result-storage';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import type { ResultStorageAudit } from './result-storage.audit';
import type { StoredRow } from './result-storage.types';

describe('deleteStoredFiles', () => {
  const ids = { id: 't1', userId: 'u1', size: 5 };
  const audit = { deleted: jest.fn() };
  const log = audit as unknown as ResultStorageAudit;
  const available = (key: string): StoredRow => ({
    ...ids,
    key,
    storageStatus: StorageStatus.Available,
  });
  const pending = (key: string): StoredRow => ({
    ...ids,
    key,
    storageStatus: StorageStatus.Pending,
  });

  /** Keys left in each place. */
  let objects: Set<string>;
  let copies: Set<string>;
  let broken: Set<string>;

  const storage = {
    delete: (key: string) => {
      if (broken.has(key)) return Promise.reject(new ResultStorageUnavailableError('EIO'));
      return Promise.resolve(objects.delete(key) ? 'deleted' : 'not_found');
    },
  } as unknown as ResultStorage;
  const staging = {
    remove: (key: string) => {
      copies.delete(key);
      return Promise.resolve();
    },
  } as unknown as ResultStaging;
  const run = (rows: StoredRow[]) => deleteStoredFiles(storage, log, 'history_retention', rows);

  beforeEach(() => {
    objects = new Set(['a', 'b', 'p', 'other']);
    copies = new Set(['a', 'p']);
    broken = new Set();
    audit.deleted.mockClear();
  });

  it('deletes the objects of the rows and no other', async () => {
    await expect(run([available('a'), available('b')])).resolves.toEqual(new Set(['a', 'b']));

    expect([...objects]).toEqual(['p', 'other']);
  });

  it('an object that is already gone is cleared', async () => {
    await expect(run([available('gone')])).resolves.toEqual(new Set(['gone']));
  });

  it('a pending row loses its object and keeps its copy until asked', async () => {
    await expect(run([pending('p')])).resolves.toEqual(new Set(['p']));

    expect(objects.has('p')).toBe(false);
    expect(copies.has('p')).toBe(true);
  });

  it('does not touch anything for rows without a key', async () => {
    const rows = [
      { ...ids, key: null, storageStatus: StorageStatus.NotRequested },
      { ...ids, key: null, storageStatus: StorageStatus.Error },
    ];

    await expect(run(rows)).resolves.toEqual(new Set());
    await removeStagedCopies(staging, rows);

    expect(objects.size).toBe(4);
    expect(copies.size).toBe(2);
  });

  it('a partial failure: only the failed key is not cleared', async () => {
    broken.add('a');

    await expect(run([available('a'), available('b'), pending('p')])).resolves.toEqual(
      new Set(['b', 'p']),
    );

    expect([...objects]).toEqual(['a', 'other']);
  });

  it('reports every file with its row and result, never the key', async () => {
    broken.add('b');
    const fields = {
      reason: 'history_retention',
      userId: 'u1',
      transformationId: 't1',
      size: 5,
      durationMs: expect.any(Number) as number,
    };

    await run([available('a'), available('gone'), available('b')]);

    expect(audit.deleted.mock.calls).toEqual([
      [{ ...fields, result: 'deleted' }],
      [{ ...fields, result: 'not_found' }],
      [{ ...fields, result: 'retry', errorCode: 'EIO' }],
    ]);
  });

  it('removes the staged copies of the pending rows only', async () => {
    await removeStagedCopies(staging, [available('a'), pending('p')]);

    expect([...copies]).toEqual(['a']);
  });

  it('does not hide an unexpected failure', async () => {
    const failing = {
      delete: () => Promise.reject(new TypeError('bug')),
    } as unknown as ResultStorage;

    await expect(
      deleteStoredFiles(failing, log, 'history_retention', [available('a')]),
    ).rejects.toThrow('bug');
  });
});
