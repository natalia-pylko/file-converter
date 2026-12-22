import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { errorCodeOf } from '@/core/logging/error-code';

import { TransformationsSettings } from '../transformations.settings';

import { TempAreaUnavailableError } from './temp-area-unavailable.error';
import type { TempPair } from './temp-files.types';

/** Only names given out by this class: the startup cleanup touches nothing else in the folder. */
const OWN_NAME = /^[0-9a-f]{32}\.(input|output)$/;
/** Far longer than any conversion: a file of another running instance is younger. */
const ABANDONED_AFTER_MS = 3_600_000;
// Windows: a file stays busy for a moment after its thread was stopped.
const REMOVE = { force: true, maxRetries: 5, retryDelay: 100 };

/** Private files of one conversion. The client's file name never becomes a part of a path. */
@Injectable()
export class TempFiles implements OnModuleInit {
  private readonly logger = new Logger('Transformations');

  constructor(private readonly settings: TransformationsSettings) {}

  /** Files of a process that died in the middle of a conversion. */
  async onModuleInit(): Promise<void> {
    try {
      await this.ensureDir();
      await this.removeAbandoned();
    } catch (error) {
      this.logger.error({
        message: 'Temporary folder is unavailable',
        event: 'transformation_temp_unavailable',
        errorCode: errorCodeOf(error) ?? 'unknown',
      });
    }
  }

  async create(): Promise<TempPair> {
    try {
      await this.ensureDir();
    } catch (error) {
      throw new TempAreaUnavailableError(errorCodeOf(error) ?? 'unknown');
    }
    const base = join(this.settings.tempDir, randomBytes(16).toString('hex'));
    const inputPath = `${base}.input`;
    const outputPath = `${base}.output`;
    return {
      inputPath,
      outputPath,
      dispose: async () => {
        await Promise.all([this.remove(inputPath), this.remove(outputPath)]);
      },
    };
  }

  private async ensureDir(): Promise<void> {
    await mkdir(this.settings.tempDir, { recursive: true, mode: 0o700 });
  }

  private async removeAbandoned(): Promise<void> {
    const before = Date.now() - ABANDONED_AFTER_MS;
    for (const name of await readdir(this.settings.tempDir)) {
      if (!OWN_NAME.test(name)) continue;
      const path = join(this.settings.tempDir, name);
      const info = await stat(path).catch(() => null);
      if (info?.isFile() && info.mtimeMs < before) {
        await this.remove(path);
      }
    }
  }

  /** The answer to the client does not depend on it; the next startup tries again. */
  private async remove(path: string): Promise<void> {
    try {
      await rm(path, REMOVE);
    } catch (error) {
      this.logger.warn({
        message: 'Temporary file was not removed',
        event: 'transformation_temp_cleanup_failed',
        errorCode: errorCodeOf(error) ?? 'unknown',
      });
    }
  }
}
