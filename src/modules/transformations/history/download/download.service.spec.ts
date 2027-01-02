import { Readable } from 'node:stream';

import { UserNotFoundException } from '../../../users/users.exceptions';
import type { UsersService } from '../../../users/users.service';
import { StorageStatus } from '../../storage-status.enum';
import type { ResultStorage } from '../../storage/result-storage';
import { ResultStorageUnavailableError } from '../../storage/result-storage-unavailable.error';
import { TransformationStatus } from '../../transformation-status.enum';
import { TransformationType } from '../../transformation-type.enum';

import type { DownloadAudit } from './download.audit';
import {
  DownloadRateLimitedException,
  FileNotReadyException,
  StoredFileNotFoundException,
  StoredFileUnavailableException,
} from './download.exceptions';
import type { DownloadLimiter } from './download.limiter';
import type { DownloadRepository } from './download.repository';
import { TransformationDownloadService } from './download.service';
import type { StoredFileRow } from './download.types';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const ITEM = 'b0000000-0000-4000-8000-000000000000';
const TARGET = 'a0000000-0000-4000-8000-000000000000';
const KEY = 'c0000000-0000-4000-8000-000000000000';

const row = (changes: Partial<StoredFileRow> = {}): StoredFileRow => ({
  status: TransformationStatus.Success,
  storageStatus: StorageStatus.Available,
  key: KEY,
  fileUntil: new Date('2027-01-01T00:00:00.000Z'),
  type: TransformationType.File,
  targetFormat: 'json',
  outputSize: 2,
  ...changes,
});

describe('TransformationDownloadService', () => {
  let rows: Record<string, StoredFileRow>;
  const stream = Readable.from(['{}']);
  const findStoredFile = jest.fn();
  const hit = jest.fn();
  const findStatusById = jest.fn();
  const read = jest.fn();
  const audit = { downloaded: jest.fn(), failed: jest.fn(), objectMissing: jest.fn() };
  const service = new TransformationDownloadService(
    { findStoredFile } as unknown as DownloadRepository,
    { hit } as unknown as DownloadLimiter,
    { findStatusById } as unknown as UsersService,
    { read } as unknown as ResultStorage,
    audit as unknown as DownloadAudit,
  );

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    jest.resetAllMocks();
    rows = { [`actor/${ITEM}`]: row() };
    findStoredFile.mockImplementation((userId: string, itemId: string) =>
      Promise.resolve(rows[`${userId}/${itemId}`] ?? null),
    );
    hit.mockResolvedValue(undefined);
    findStatusById.mockResolvedValue({ id: TARGET, status: 'active' });
    read.mockResolvedValue({ status: 'found', stream, size: 2 });
  });

  afterEach(() => jest.useRealTimers());

  it('gives the stored object of an own row with the headers of its format', async () => {
    await expect(service.downloadOwn('actor', ITEM)).resolves.toEqual({
      stream,
      size: 2,
      contentType: 'application/json; charset=utf-8',
      extension: 'json',
    });
    expect(read).toHaveBeenCalledWith(KEY);
    expect(hit).toHaveBeenCalledWith('actor');
  });

  it("looks for the row only under its owner: another user's item is a 404", async () => {
    rows = { [`other/${ITEM}`]: row() };

    await expect(service.downloadOwn('actor', ITEM)).rejects.toBeInstanceOf(
      StoredFileNotFoundException,
    );
    expect(findStoredFile).toHaveBeenCalledWith('actor', ITEM);
    expect(read).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<StoredFileRow>]>([
    ['the storage failed', { storageStatus: StorageStatus.Error, key: null, fileUntil: null }],
    [
      'saving was not requested',
      { storageStatus: StorageStatus.NotRequested, key: null, fileUntil: null },
    ],
    ['the conversion failed', { status: TransformationStatus.Error }],
    ['the file has just expired', { fileUntil: NOW }],
  ])('404 when %s', async (_case, changes) => {
    rows[`actor/${ITEM}`] = row(changes);

    await expect(service.downloadOwn('actor', ITEM)).rejects.toBeInstanceOf(
      StoredFileNotFoundException,
    );
    expect(read).not.toHaveBeenCalled();
  });

  it('404 for an item id that is not a UUID, without asking the database', async () => {
    await expect(service.downloadOwn('actor', 'no-such-item')).rejects.toBeInstanceOf(
      StoredFileNotFoundException,
    );
    expect(findStoredFile).not.toHaveBeenCalled();
  });

  it('409 while the object is not written yet', async () => {
    rows[`actor/${ITEM}`] = row({ storageStatus: StorageStatus.Pending, fileUntil: null });

    await expect(service.downloadOwn('actor', ITEM)).rejects.toBeInstanceOf(FileNotReadyException);
    expect(read).not.toHaveBeenCalled();
  });

  it('503 and a mismatch event when the object is missing', async () => {
    read.mockResolvedValue({ status: 'not_found' });

    await expect(service.downloadOwn('actor', ITEM)).rejects.toBeInstanceOf(
      StoredFileUnavailableException,
    );
    expect(audit.objectMissing).toHaveBeenCalledWith({
      actorUserId: 'actor',
      scope: 'self',
      itemId: ITEM,
    });
  });

  it('503 when the storage is unavailable, not reported as a missing object', async () => {
    read.mockRejectedValue(new ResultStorageUnavailableError('EIO'));

    await expect(service.downloadOwn('actor', ITEM)).rejects.toBeInstanceOf(
      StoredFileUnavailableException,
    );
    expect(audit.objectMissing).not.toHaveBeenCalled();
  });

  it('over the limit: 429 before the row is read', async () => {
    hit.mockRejectedValue(new DownloadRateLimitedException(5));

    await expect(service.downloadOfUser('actor', TARGET, ITEM)).rejects.toBeInstanceOf(
      DownloadRateLimitedException,
    );
    expect(findStatusById).not.toHaveBeenCalled();
    expect(findStoredFile).not.toHaveBeenCalled();
  });

  it('gives an administrator the file of the target user', async () => {
    rows = { [`${TARGET}/${ITEM}`]: row() };

    await expect(service.downloadOfUser('actor', TARGET, ITEM)).resolves.toMatchObject({
      stream,
    });
    expect(findStoredFile).toHaveBeenCalledWith(TARGET, ITEM);
    expect(audit.downloaded).toHaveBeenCalledWith({
      actorUserId: 'actor',
      scope: 'admin',
      targetUserId: TARGET,
      itemId: ITEM,
      size: 2,
      durationMs: 0,
    });
  });

  it.each([
    ['is missing', TARGET],
    ['id is not a UUID', 'no-such-user'],
  ])('404 when the target user %s, the row is not read', async (_case, target) => {
    findStatusById.mockResolvedValue(null);

    await expect(service.downloadOfUser('actor', target, ITEM)).rejects.toBeInstanceOf(
      UserNotFoundException,
    );
    expect(findStoredFile).not.toHaveBeenCalled();
  });
});
