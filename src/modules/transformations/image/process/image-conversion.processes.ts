import { type ChildProcess, fork } from 'node:child_process';
import { tmpdir } from 'node:os';
import { extname } from 'node:path';

import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';

import { errorCodeOf } from '@/core/logging/error-code';

import { ConversionPoolBusyError } from '../../conversion-pool-busy.error';
import { ImageTransformationsSettings } from '../image-transformations.settings';
import type {
  ImageConversionJob,
  ImageConversionResult,
  WorkerMessage,
} from './image-conversion.types';
import { ProcessSlots } from './process-slots';

/** Native image code cannot be interrupted, so each conversion gets a process that can be killed. */
@Injectable()
export class ImageConversionProcesses implements OnApplicationShutdown {
  private readonly logger = new Logger('Transformations');
  private readonly slots: ProcessSlots;
  private readonly stopping = new AbortController();
  private readonly running = new Set<Promise<ImageConversionResult>>();

  constructor(private readonly settings: ImageTransformationsSettings) {
    this.slots = new ProcessSlots(settings.processes, settings.queue);
  }

  /** Rejects only with ConversionPoolBusyError: then nothing was started. */
  async run(job: ImageConversionJob, signal: AbortSignal): Promise<ImageConversionResult> {
    const stop = AbortSignal.any([signal, this.stopping.signal]);
    let release: () => void;
    try {
      release = await this.slots.acquire(stop);
    } catch (error) {
      if (error instanceof ConversionPoolBusyError) throw error;
      return this.stopped();
    }
    const conversion = this.convert(job, stop);
    this.running.add(conversion);
    try {
      const result = await conversion;
      if (!result.ok && result.errorName !== undefined) {
        this.logFailure(result.errorName);
      }
      return result;
    } finally {
      this.running.delete(conversion);
      release();
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping.abort();
    await Promise.all(this.running);
  }

  /** Ends only when the process has ended: until then Windows does not let its files be removed. */
  private async convert(
    job: ImageConversionJob,
    stop: AbortSignal,
  ): Promise<ImageConversionResult> {
    let child: ChildProcess;
    try {
      child = this.start();
    } catch (error) {
      return { ok: false, code: 'converter_unavailable', errorName: errorCodeOf(error) ?? 'fork' };
    }
    const ended = waitForExit(child);
    let done = () => {};
    const result = await new Promise<ImageConversionResult>((resolve) => {
      child.on('message', (message: WorkerMessage) => {
        if (message !== 'ready') {
          resolve(message);
          return;
        }
        // A failure to send means that the process is gone: `ended` reports it.
        child.send(job, () => undefined);
      });
      const onStop = () => resolve(this.stopped());
      if (stop.aborted) onStop();
      stop.addEventListener('abort', onStop, { once: true });
      // Gone at start or at work: course 4.2.2 §1.4 has no 500, the library is unavailable.
      void ended.then((errorName) =>
        resolve({ ok: false, code: 'converter_unavailable', errorName }),
      );
      // Otherwise the listener keeps this closure and the process object until the timeout.
      done = () => stop.removeEventListener('abort', onStop);
    });
    done();
    child.kill('SIGKILL');
    await ended;
    return result;
  }

  private start(): ChildProcess {
    const { workerFile } = this.settings;
    return fork(workerFile, {
      execArgv: extname(workerFile) === '.ts' ? ['-r', 'ts-node/register/transpile-only'] : [],
      // The process reads untrusted files and gets no secret from the environment.
      env: { SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), TMPDIR: tmpdir() },
      // Its output is dropped: messages of the image library may describe the file.
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
  }

  private stopped(): ImageConversionResult {
    return {
      ok: false,
      code: this.stopping.signal.aborted ? 'converter_unavailable' : 'timeout',
    };
  }

  private logFailure(errorName: string): void {
    this.logger.error({
      message: `Conversion process failed: ${errorName}`,
      event: 'transformation_worker_failed',
      errorName,
    });
  }
}

/** Resolves when there is no process any more, with a name of the reason for the log. */
const waitForExit = (child: ChildProcess): Promise<string> =>
  new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve(`exit ${code ?? signal}`));
    child.on('error', (error) => {
      // Never started: no `exit` will come. Later errors (kill, send) are followed by it.
      if (child.pid === undefined) resolve(errorCodeOf(error) ?? 'fork');
    });
  });
