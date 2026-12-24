import { constants } from 'node:fs';
import { copyFile, mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { Injectable, Logger } from '@nestjs/common';
import { isUUID } from 'class-validator';

import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { ResultStorageSettings } from './result-storage.settings';

// Not `errorCodeOf`: it needs `instanceof Error`, which fs errors fail under Jest.
const fsCode = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';

// Windows: a file stays busy for a moment after its stream was closed.
const REMOVE = { force: true, maxRetries: 5, retryDelay: 100 };

/** Local copy of a result until the background write; local also when the storage is remote. */
@Injectable()
export class ResultStaging {
  private readonly logger = new Logger('Transformations');
  private readonly dir: string;

  constructor(settings: ResultStorageSettings) {
    this.dir = join(settings.dir, 'staging');
  }

  async put(key: string, fromPath: string): Promise<void> {
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      // A copy, not `link`: the conversion's temporary folder may be on another disk.
      await copyFile(fromPath, join(this.dir, key), constants.COPYFILE_EXCL);
    } catch (error) {
      throw new ResultStorageUnavailableError(fsCode(error));
    }
  }

  /** `null`: there is no copy. */
  async open(key: string): Promise<Readable | null> {
    try {
      const handle = await open(join(this.dir, key), 'r');
      return handle.createReadStream();
    } catch (error) {
      // A missing folder (a volume not mounted yet) is an outage, not a lost copy.
      if (fsCode(error) === 'ENOENT' && (await stat(this.dir).catch(() => null))?.isDirectory()) {
        return null;
      }
      throw new ResultStorageUnavailableError(fsCode(error));
    }
  }

  /** Keys of the copies made before `before`. */
  async listOlderThan(before: Date): Promise<string[]> {
    try {
      const keys: string[] = [];
      for (const name of await readdir(this.dir)) {
        if (!isUUID(name)) continue;
        const info = await stat(join(this.dir, name)).catch(() => null);
        if (info?.isFile() && info.mtimeMs < before.getTime()) keys.push(name);
      }
      return keys;
    } catch (error) {
      if (fsCode(error) === 'ENOENT') return [];
      throw new ResultStorageUnavailableError(fsCode(error));
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await rm(join(this.dir, key), REMOVE);
    } catch (error) {
      this.logger.warn({
        message: 'Staged result was not removed',
        event: 'transformation_staging_cleanup_failed',
        errorCode: fsCode(error),
      });
    }
  }
}
