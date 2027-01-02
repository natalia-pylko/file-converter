import { randomBytes } from 'node:crypto';
import { link, open, opendir, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { errorCodeOf, errorCodeOrName } from '@/core/logging/error-code';
import { createStorageMarker, requireStorageMarker } from '@/core/storage/storage-marker';

import { isPhotoKey } from './is-photo-key';
import { PhotoStorage } from './photo-storage';
import { photoStorageFailure } from './photo-storage-failure';
import {
  ORPHAN_PAGE_SIZE,
  PHOTO_STORAGE_MARKER,
  PHOTO_TEMP_MARK,
  UNFINISHED_PHOTO,
} from './photo-storage.constants';
import {
  type PhotoDeleteResult,
  type PhotoReadResult,
  PhotoStorageUnavailableError,
} from './photo-storage.types';
import { UsersSettings } from './users-settings';

/** Local storage: files of one folder on this machine (single instance only). */
@Injectable()
export class LocalPhotoStorage extends PhotoStorage implements OnModuleInit {
  private readonly logger = new Logger(LocalPhotoStorage.name);

  constructor(private readonly settings: UsersSettings) {
    super();
  }

  /** Never creates the marker in production: an unmounted volume would read as "no photos". */
  async onModuleInit(): Promise<void> {
    const dir = resolve(this.settings.photoDir);
    try {
      if (this.settings.nodeEnv !== 'production') {
        await createStorageMarker(dir, PHOTO_STORAGE_MARKER);
      }
      await requireStorageMarker(dir, PHOTO_STORAGE_MARKER);
      await this.removeUnfinished(dir);
    } catch (error) {
      this.logger.error({
        message: 'Photo storage is not ready',
        event: 'users_photo_storage_missing',
        errorCode: errorCodeOrName(error),
      });
    }
  }

  /** Writes a dead process left. No age check: this storage has a single instance. */
  private async removeUnfinished(dir: string): Promise<void> {
    for (const name of await readdir(dir)) {
      if (UNFINISHED_PHOTO.test(name)) await rm(join(dir, name), { force: true });
    }
  }

  async read(key: string): Promise<PhotoReadResult> {
    if (!isPhotoKey(key)) {
      return { status: 'not_found' };
    }
    const dir = resolve(this.settings.photoDir);
    const file = join(dir, key);
    try {
      // Opened here, not lazily by the stream: a file that cannot be opened must fail before any header is sent.
      const handle = await open(file, 'r');
      try {
        if (!(await handle.stat()).isFile()) {
          await handle.close();
          return { status: 'not_found' };
        }
      } catch (error) {
        await handle.close();
        throw error;
      }
      return { status: 'found', stream: handle.createReadStream() };
    } catch (error) {
      const failure = await this.findStorageFailure(dir, error);
      if (!failure) {
        return { status: 'not_found' };
      }
      // Only the code: a path or message could carry the key or the folder.
      this.logger.warn({
        message: 'Photo storage read failed',
        errorCode: errorCodeOrName(failure),
      });
      return { status: 'unavailable' };
    }
  }

  async write(key: string, bytes: Buffer): Promise<void> {
    if (!isPhotoKey(key)) {
      throw new Error('Invalid photo key');
    }
    const dir = resolve(this.settings.photoDir);
    const temp = join(dir, `${key}${PHOTO_TEMP_MARK}${randomBytes(8).toString('hex')}`);
    try {
      await requireStorageMarker(dir, PHOTO_STORAGE_MARKER);
      await writeFile(temp, bytes, { flag: 'wx' });
      // `link` fails on an existing key (rename would overwrite), and readers never see half a file.
      await link(temp, join(dir, key));
    } catch (error) {
      throw this.storageFailure('write', error);
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  }

  async delete(key: string): Promise<PhotoDeleteResult> {
    if (!isPhotoKey(key)) {
      return 'not_found';
    }
    const dir = resolve(this.settings.photoDir);
    try {
      await unlink(join(dir, key));
      return 'deleted';
    } catch (error) {
      const failure = await this.findStorageFailure(dir, error);
      if (!failure) {
        return 'not_found';
      }
      throw this.storageFailure('delete', failure);
    }
  }

  async *listOlderThan(before: Date): AsyncGenerator<string[]> {
    const dir = resolve(this.settings.photoDir);
    try {
      await requireStorageMarker(dir, PHOTO_STORAGE_MARKER);
      let keys: string[] = [];
      let read = 0;
      // `opendir`, not `readdir`: the names of a big folder never sit in memory at once.
      for await (const { name } of await opendir(dir)) {
        if (isPhotoKey(name)) {
          const info = await stat(join(dir, name)).catch(() => null);
          if (info?.isFile() && info.mtime < before) keys.push(name);
        }
        // Counted by entries read, not keys found: the consumer checks for shutdown per page.
        if (++read === ORPHAN_PAGE_SIZE) {
          yield keys;
          keys = [];
          read = 0;
        }
      }
      if (read > 0) yield keys;
    } catch (error) {
      throw this.storageFailure('list', error);
    }
  }

  private storageFailure(operation: string, error: unknown): PhotoStorageUnavailableError {
    return photoStorageFailure(this.logger, operation, errorCodeOrName(error));
  }

  /** Null: only the photo is missing. A missing marker or folder is a broken storage. */
  private async findStorageFailure(dir: string, error: unknown): Promise<unknown> {
    if (errorCodeOf(error) !== 'ENOENT') {
      return error;
    }
    try {
      await requireStorageMarker(dir, PHOTO_STORAGE_MARKER);
      return null;
    } catch (failure) {
      return failure;
    }
  }
}
