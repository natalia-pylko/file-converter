import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';

import { UserNotFoundException } from '@/modules/users/users.exceptions';
import { UsersService } from '@/modules/users/users.service';

import { StorageStatus } from '../../storage-status.enum';
import { ResultStorage } from '../../storage/result-storage';
import { ResultStorageUnavailableError } from '../../storage/result-storage-unavailable.error';
import type { StoredFileRead } from '../../storage/result-storage.types';
import { TransformationStatus } from '../../transformation-status.enum';
import { DownloadAudit } from './download.audit';
import {
  FileNotReadyException,
  StoredFileNotFoundException,
  StoredFileUnavailableException,
} from './download.exceptions';
import { DownloadLimiter } from './download.limiter';
import { DownloadRepository } from './download.repository';
import type { DownloadedFile, DownloadRequest } from './download.types';
import { resolveStoredFileOutput } from './resolve-stored-file-output';

/** A stored result as a stream. The permission is already checked by the guard. */
@Injectable()
export class TransformationDownloadService {
  constructor(
    private readonly repository: DownloadRepository,
    private readonly limiter: DownloadLimiter,
    private readonly users: UsersService,
    private readonly storage: ResultStorage,
    private readonly audit: DownloadAudit,
  ) {}

  downloadOwn(actorUserId: string, itemId: string): Promise<DownloadedFile> {
    return this.download({ actorUserId, scope: 'self', itemId });
  }

  downloadOfUser(
    actorUserId: string,
    targetUserId: string,
    itemId: string,
  ): Promise<DownloadedFile> {
    return this.download({ actorUserId, scope: 'admin', targetUserId, itemId });
  }

  private async download(request: DownloadRequest): Promise<DownloadedFile> {
    const started = Date.now();
    try {
      // First of all: guessing ids is limited too.
      await this.limiter.hit(request.actorUserId);
      const file = await this.openFile(request);
      this.audit.downloaded({ ...request, size: file.size, durationMs: Date.now() - started });
      return file;
    } catch (error) {
      this.audit.failed(request, error);
      throw error;
    }
  }

  private async openFile(request: DownloadRequest): Promise<DownloadedFile> {
    const { actorUserId, targetUserId, itemId } = request;
    // A non-UUID id is no user; asking Postgres for it would be a 500.
    if (
      targetUserId !== undefined &&
      !(isUUID(targetUserId) && (await this.users.findStatusById(targetUserId)))
    ) {
      throw new UserNotFoundException();
    }
    const row = isUUID(itemId)
      ? await this.repository.findStoredFile(targetUserId ?? actorUserId, itemId)
      : null;
    if (!row || row.status !== TransformationStatus.Success) {
      throw new StoredFileNotFoundException();
    }
    if (row.storageStatus === StorageStatus.Pending) {
      throw new FileNotReadyException();
    }
    // The term is checked here too: the cleanup may not have run yet.
    if (
      row.storageStatus !== StorageStatus.Available ||
      !row.key ||
      !row.fileUntil ||
      row.fileUntil <= new Date()
    ) {
      throw new StoredFileNotFoundException();
    }
    const output = resolveStoredFileOutput(row.type, row.targetFormat);
    if (!output) {
      throw new StoredFileUnavailableException();
    }
    const stored = await this.read(row.key);
    if (stored.status === 'not_found') {
      this.audit.objectMissing(request);
      throw new StoredFileUnavailableException();
    }
    return { ...output, stream: stored.stream, size: stored.size };
  }

  private async read(key: string): Promise<StoredFileRead> {
    try {
      return await this.storage.read(key);
    } catch (error) {
      if (error instanceof ResultStorageUnavailableError) {
        throw new StoredFileUnavailableException();
      }
      throw error;
    }
  }
}
