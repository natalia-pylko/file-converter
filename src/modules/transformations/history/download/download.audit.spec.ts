import { Logger } from '@nestjs/common';

import { UserNotFoundException } from '@/modules/users/users.exceptions';

import { DownloadAudit } from './download.audit';
import {
  DownloadRateLimitedException,
  FileNotReadyException,
  StoredFileNotFoundException,
  StoredFileUnavailableException,
} from './download.exceptions';
import type { DownloadRequest } from './download.types';

const ITEM_ID = '6f1d4a52-6d0c-4c55-9a3e-0b1f3c1f7a10';
const TARGET_ID = '0a4f6c0e-9f0b-4d8e-8a55-3a1c2f4b5d6e';
const request: DownloadRequest = { actorUserId: 'u1', scope: 'self', itemId: ITEM_ID };
const logged = { actorUserId: 'u1', scope: 'self', transformationId: ITEM_ID };

describe('DownloadAudit', () => {
  const audit = new DownloadAudit();
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('a download: who, which row, size and duration', () => {
    audit.downloaded({ ...request, size: 42, durationMs: 7 });

    expect(log).toHaveBeenCalledWith({
      message: 'Stored result downloaded',
      event: 'transformation_file_downloaded',
      action: 'download',
      result: 'ok',
      ...logged,
      size: 42,
      durationMs: 7,
    });
  });

  it.each([
    [new StoredFileNotFoundException(), 'not_found'],
    [new UserNotFoundException(), 'not_found'],
    [new FileNotReadyException(), 'not_ready'],
    [new DownloadRateLimitedException(5), 'rate_limited'],
    [new StoredFileUnavailableException(), 'unavailable'],
  ])('a refusal has its own event: %s', (refusal, result) => {
    audit.failed(request, refusal);

    expect(warn).toHaveBeenCalledWith({
      message: `Stored result not downloaded (${result})`,
      event: `transformation_file_download_${result}`,
      action: 'download',
      result,
      ...logged,
    });
  });

  it('an administrator request names the target', () => {
    audit.failed(
      { ...request, scope: 'admin', targetUserId: TARGET_ID },
      new StoredFileNotFoundException(),
    );

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'admin', targetUserId: TARGET_ID }),
    );
  });

  it('never writes text from the URL that is not an id', () => {
    audit.failed(
      { actorUserId: 'u1', scope: 'admin', targetUserId: '../private', itemId: 'private\n' },
      new StoredFileNotFoundException(),
    );

    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private');
  });

  it('a row without its object is an error to look into', () => {
    audit.objectMissing(request);

    expect(error).toHaveBeenCalledWith({
      message: 'Stored object is missing',
      event: 'stored_object_missing',
      action: 'download',
      ...logged,
    });
  });

  it('leaves any other error to HttpExceptionFilter', () => {
    audit.failed(request, new Error('private'));

    expect([log, warn, error].every((spy) => spy.mock.calls.length === 0)).toBe(true);
  });
});
