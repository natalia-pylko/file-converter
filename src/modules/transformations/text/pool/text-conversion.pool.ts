import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { Piscina } from 'piscina';

import { TextTransformationsSettings } from '../text-transformations.settings';
import { ConversionPoolBusyError } from '../../conversion-pool-busy.error';
import type { TextConversionJob, TextConversionResult } from './text-conversion.types';

// .ts under Jest, .js in the build: the thread starts from the same kind of file as this one.
const EXTENSION = extname(__filename);
const WORKER_FILE = join(__dirname, `text-conversion.worker${EXTENSION}`);

const OUT_OF_MEMORY = 'ERR_WORKER_OUT_OF_MEMORY';

/** The system code when there is one, else the class; never the message. */
const nameOf = (error: unknown): string => {
  // By properties: an error made outside the module's realm is not `instanceof Error`.
  const { code, name } = Object(error) as { code?: string; name?: string };
  return code ?? name ?? typeof error;
};

/** Parsing 10 MiB on the main thread would stop every other request; here it stops only its thread. */
@Injectable()
export class TextConversionPool implements OnApplicationShutdown {
  private readonly logger = new Logger('Transformations');
  private pool?: Piscina<TextConversionJob, TextConversionResult>;
  private active = 0;

  constructor(private readonly settings: TextTransformationsSettings) {}

  /** Rejects only with ConversionPoolBusyError: then nothing was started. */
  async run(job: TextConversionJob, signal: AbortSignal): Promise<TextConversionResult> {
    // Counted here: piscina tells a full queue from other failures only by the message.
    if (this.active >= this.settings.poolThreads + this.settings.poolQueue) {
      throw new ConversionPoolBusyError();
    }
    this.active += 1;
    try {
      const result = await this.threads().run(job, { signal });
      if (!result.ok && result.errorName !== undefined) {
        this.logFailure(result.errorName);
      }
      return result;
    } catch (error) {
      return this.toResult(error, signal);
    } finally {
      this.active -= 1;
    }
  }

  /** After the HTTP server has closed: no request waits for a thread any more. */
  async onApplicationShutdown(): Promise<void> {
    await this.pool?.destroy();
  }

  /** The threads start with the first conversion. */
  private threads(): Piscina<TextConversionJob, TextConversionResult> {
    this.pool ??= this.createPool();
    return this.pool;
  }

  private createPool(): Piscina<TextConversionJob, TextConversionResult> {
    const { poolThreads, workerMemoryMb } = this.settings;
    const pool = new Piscina<TextConversionJob, TextConversionResult>({
      filename: WORKER_FILE,
      // As many as the maximum: only up to the minimum is a dead thread replaced for the waiting tasks.
      minThreads: poolThreads,
      maxThreads: poolThreads,
      resourceLimits: { maxOldGenerationSizeMb: workerMemoryMb },
      execArgv: EXTENSION === '.ts' ? ['-r', 'ts-node/register/transpile-only'] : [],
      // The thread reads untrusted documents and gets no secret from the environment.
      env: { TEMP: tmpdir(), TMPDIR: tmpdir() },
    });
    // A thread may die after its task is gone (timeout, then out of memory): unhandled, it ends the process.
    pool.on('error', (error: unknown) => this.logFailure(nameOf(error)));
    return pool;
  }

  private toResult(error: unknown, signal: AbortSignal): TextConversionResult {
    if (signal.aborted) {
      return { ok: false, code: 'timeout' };
    }
    const name = nameOf(error);
    // Out of memory too: with too small a limit every document would silently look too complex.
    this.logFailure(name);
    return { ok: false, code: name === OUT_OF_MEMORY ? 'document_too_complex' : 'internal_error' };
  }

  private logFailure(errorName: string): void {
    this.logger.error({
      message: `Conversion thread failed: ${errorName}`,
      event: 'transformation_worker_failed',
      errorName,
    });
  }
}
