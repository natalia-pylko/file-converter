import { constants } from 'node:fs';
import { copyFile, mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { isUUID } from 'class-validator';

import { errorCodeOrName } from '@/core/logging/error-code';
import { createStorageMarker, requireStorageMarker } from '@/core/storage/storage-marker';

import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { STORAGE_MARKER } from './result-storage.constants';
import { ResultStorageSettings } from './result-storage.settings';

// Windows: a file stays busy for a moment after its stream was closed.
const REMOVE = { force: true, maxRetries: 5, retryDelay: 100 };

/** Local copy of a result until the background write; local also when the storage is remote. */
@Injectable()
export class ResultStaging implements OnModuleInit {
  private readonly logger = new Logger('Transformations');
  private readonly dir: string;

  constructor(private readonly settings: ResultStorageSettings) {
    this.dir = join(settings.dir, 'staging');
  }

  /** Own marker: with a remote storage no local adapter creates it. A failure does not stop the app. */
  async onModuleInit(): Promise<void> {
    if (!this.settings.createMarker) return;
    try {
      await createStorageMarker(this.settings.dir, STORAGE_MARKER);
    } catch (error) {
      this.logger.warn({
        message: 'Result staging marker was not created',
        event: 'transformation_staging_init_failed',
        errorCode: errorCodeOrName(error),
      });
    }
  }

  async put(key: string, fromPath: string): Promise<void> {
    await this.requireMounted();
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      // A copy, not `link`: the conversion's temporary folder may be on another disk.
      await copyFile(fromPath, join(this.dir, key), constants.COPYFILE_EXCL);
    } catch (error) {
      throw new ResultStorageUnavailableError(errorCodeOrName(error));
    }
  }

  /** `null`: there is no copy. */
  async open(key: string): Promise<{ stream: Readable; size: number } | null> {
    try {
      const handle = await open(join(this.dir, key), 'r');
      try {
        const { size } = await handle.stat();
        return { stream: handle.createReadStream(), size };
      } catch (error) {
        await handle.close();
        throw error;
      }
    } catch (error) {
      // A missing marker or folder is an outage, not a lost copy.
      if (errorCodeOrName(error) === 'ENOENT') {
        await this.requireMounted();
        if ((await stat(this.dir).catch(() => null))?.isDirectory()) return null;
      }
      throw new ResultStorageUnavailableError(errorCodeOrName(error));
    }
  }

  private async requireMounted(): Promise<void> {
    try {
      await requireStorageMarker(this.settings.dir, STORAGE_MARKER);
    } catch (error) {
      throw new ResultStorageUnavailableError(errorCodeOrName(error));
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
      if (errorCodeOrName(error) === 'ENOENT') return [];
      throw new ResultStorageUnavailableError(errorCodeOrName(error));
    }
  }

  /** False: the copy may still be there. */
  async remove(key: string): Promise<boolean> {
    try {
      await rm(join(this.dir, key), REMOVE);
      return true;
    } catch (error) {
      this.logger.warn({
        message: 'Staged result was not removed',
        event: 'transformation_staging_cleanup_failed',
        errorCode: errorCodeOrName(error),
      });
      return false;
    }
  }
}
