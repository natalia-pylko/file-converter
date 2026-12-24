import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, mkdir, open, readdir, rm, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { isUUID } from 'class-validator';

import { ResultStorage } from './result-storage';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { ResultStorageSettings } from './result-storage.settings';
import type { StoredFileDelete, StoredFileRead } from './result-storage.types';

// Not `errorCodeOf`: it needs `instanceof Error`, which fs errors fail under Jest.
const fsCode = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';

const UNFINISHED = /^[0-9a-f-]{36}\.tmp-[0-9a-f]{16}$/;

/** Local storage: files of one folder on this machine (single instance only). */
@Injectable()
export class LocalResultStorage extends ResultStorage implements OnModuleInit {
  private readonly logger = new Logger('Transformations');
  private readonly dir: string;

  constructor(settings: ResultStorageSettings) {
    super();
    this.dir = join(settings.dir, 'objects');
  }

  /** A failure does not stop the app: conversions work without the storage. */
  async onModuleInit(): Promise<void> {
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await this.removeUnfinished();
    } catch (error) {
      this.unavailable('init', error);
    }
  }

  /** Writes a dead process left. No age check: this storage has a single instance. */
  private async removeUnfinished(): Promise<void> {
    for (const name of await readdir(this.dir)) {
      if (UNFINISHED.test(name)) await rm(join(this.dir, name), { force: true });
    }
  }

  async save(key: string, content: Readable): Promise<void> {
    if (!isUUID(key)) {
      content.destroy();
      throw new ResultStorageUnavailableError('invalid_key');
    }
    const temp = join(this.dir, `${key}.tmp-${randomBytes(8).toString('hex')}`);
    try {
      await pipeline(content, createWriteStream(temp, { flags: 'wx' }));
      // `link` never overwrites an existing object, and readers never see half a file.
      await link(temp, join(this.dir, key));
    } catch (error) {
      if (fsCode(error) !== 'EEXIST') {
        throw this.unavailable('save', error);
      }
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }

  async read(key: string): Promise<StoredFileRead> {
    const file = this.pathOf(key);
    try {
      // Opened here, not lazily by the stream: a failure must come before any header is sent.
      const handle = await open(file, 'r');
      try {
        const { size } = await handle.stat();
        return { status: 'found', stream: handle.createReadStream(), size };
      } catch (error) {
        await handle.close();
        throw error;
      }
    } catch (error) {
      if (await this.isMissingObject(error)) {
        return { status: 'not_found' };
      }
      throw this.unavailable('read', error);
    }
  }

  async delete(key: string): Promise<StoredFileDelete> {
    const file = this.pathOf(key);
    try {
      await unlink(file);
      return 'deleted';
    } catch (error) {
      if (await this.isMissingObject(error)) {
        return 'not_found';
      }
      throw this.unavailable('delete', error);
    }
  }

  /** A path is never built from anything but a UUID. */
  private pathOf(key: string): string {
    if (!isUUID(key)) {
      throw new ResultStorageUnavailableError('invalid_key');
    }
    return join(this.dir, key);
  }

  /** A missing folder is a broken storage, not a missing object. */
  private async isMissingObject(error: unknown): Promise<boolean> {
    if (fsCode(error) !== 'ENOENT') {
      return false;
    }
    const folder = await stat(this.dir).catch(() => null);
    return folder?.isDirectory() ?? false;
  }

  private unavailable(operation: string, error: unknown): ResultStorageUnavailableError {
    const errorCode = fsCode(error);
    this.logger.warn({
      message: 'Result storage operation failed',
      event: 'transformation_storage_failed',
      operation,
      errorCode,
    });
    return new ResultStorageUnavailableError(errorCode);
  }
}
