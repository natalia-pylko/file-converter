import { Injectable, Logger } from '@nestjs/common';
import { isUUID } from 'class-validator';

import { UserNotFoundException } from '@/modules/users/users.exceptions';

import {
  DownloadRateLimitedException,
  FileNotReadyException,
  StoredFileNotFoundException,
  StoredFileUnavailableException,
} from './download.exceptions';
import type { DownloadRequest } from './download.types';

const REFUSALS = [
  [StoredFileNotFoundException, 'not_found'],
  [UserNotFoundException, 'not_found'],
  [FileNotReadyException, 'not_ready'],
  [DownloadRateLimitedException, 'rate_limited'],
  [StoredFileUnavailableException, 'unavailable'],
] as const;

/** Never a key, a path or a file name. */
@Injectable()
export class DownloadAudit {
  private readonly logger = new Logger('Transformations');

  downloaded(fields: DownloadRequest & { size: number; durationMs: number }): void {
    const { size, durationMs } = fields;
    this.logger.log({
      message: 'Stored result downloaded',
      event: 'transformation_file_downloaded',
      action: 'download',
      result: 'ok',
      ...this.requestFields(fields),
      size,
      durationMs,
    });
  }

  /** Only the refusals of the download itself; 401 and 403 are logged by the guard, the rest by HttpExceptionFilter. */
  failed(request: DownloadRequest, error: unknown): void {
    const result = REFUSALS.find(([type]) => error instanceof type)?.[1];
    if (!result) {
      return;
    }
    this.logger.warn({
      message: `Stored result not downloaded (${result})`,
      event: `transformation_file_download_${result}`,
      action: 'download',
      result,
      ...this.requestFields(request),
    });
  }

  /** The row says the file is stored, the storage has no object. */
  objectMissing(request: DownloadRequest): void {
    this.logger.error({
      message: 'Stored object is missing',
      event: 'stored_object_missing',
      action: 'download',
      ...this.requestFields(request),
    });
  }

  // An id from the URL is written only if it is an id.
  private requestFields({ actorUserId, scope, targetUserId, itemId }: DownloadRequest) {
    return {
      actorUserId,
      scope,
      ...(isUUID(targetUserId) && { targetUserId }),
      ...(isUUID(itemId) && { transformationId: itemId }),
    };
  }
}
