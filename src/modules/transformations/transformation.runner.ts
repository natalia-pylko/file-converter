import { randomUUID } from 'node:crypto';
import { type FileHandle, open } from 'node:fs/promises';

import { Injectable } from '@nestjs/common';

import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { errorCodeOf } from '@/core/logging/error-code';
import { withSpan } from '@/core/telemetry/with-span';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';

import { ConversionPoolBusyError } from './conversion-pool-busy.error';
import { ConverterRegistry } from './converter.registry';
import type { ConversionOptions, ConversionOutcome, Converter } from './converter.types';
import { RecordedFailure } from './recorded-failure.error';
import { StorageStatus } from './storage-status.enum';
import { ResultStaging } from './storage/result-staging';
import { ResultStorageUnavailableError } from './storage/result-storage-unavailable.error';
import { TempAreaUnavailableError } from './temp/temp-area-unavailable.error';
import { TempFiles } from './temp/temp-files';
import type { TempPair } from './temp/temp-files.types';
import { toConversionException } from './to-conversion-exception';
import type { TransformationType } from './transformation-type.enum';
import { TransformationsAudit } from './transformations.audit';
import {
  ConversionBusyException,
  ConversionLimitException,
  HistoryUnavailableException,
  TempAreaUnavailableException,
  UnsupportedFormatException,
} from './transformations.exceptions';
import { TransformationsRepository } from './transformations.repository';
import { TransformationsSettings } from './transformations.settings';
import type {
  AttemptFields,
  FinishedTransformation,
  NewTransformation,
  ReceivedInput,
  StagedResult,
} from './transformations.types';
import { UserConversionLimiter } from './user-conversion.limiter';

/** A converted file, already open: it cannot disappear between the history row and the answer. */
type OpenedOutcome =
  | (Extract<ConversionOutcome, { ok: true }> & { file: FileHandle })
  | (Extract<ConversionOutcome, { ok: false }> & { causeCode?: string });

/** Course 4.2.0: the same way for every kind of file — receive, convert, record, only then answer. */
@Injectable()
export class TransformationRunner {
  constructor(
    private readonly registry: ConverterRegistry,
    private readonly temp: TempFiles,
    private readonly history: TransformationsRepository,
    private readonly settings: TransformationsSettings,
    private readonly audit: TransformationsAudit,
    private readonly limiter: UserConversionLimiter,
    private readonly staging: ResultStaging,
    private readonly database: DatabaseOutageCheck,
  ) {}

  /** The temporary files and the user's slot are held until the result stream closes; any failure frees both. */
  async run(
    userId: string,
    type: TransformationType,
    receive: (inputPath: string) => Promise<ReceivedInput>,
  ): Promise<FinishedTransformation> {
    // The span covers receiving, the worker and the history row; sending the stream comes after it.
    return withSpan('transformation.run', { 'transformation.type': type }, async () => {
      const attempt: AttemptFields = { transformationId: randomUUID(), userId, type };
      const release = this.limiter.tryAcquire(userId);
      let files: TempPair | undefined;
      try {
        if (!release) throw new ConversionLimitException();
        const pair = await this.temp.create();
        files = pair;
        const finished = await this.convertAndRecord(attempt, pair, await receive(pair.inputPath));
        finished.stream.once('close', () => {
          release();
          void pair.dispose();
        });
        return finished;
      } catch (error) {
        release?.();
        await files?.dispose();
        throw this.report(error, attempt);
      }
    });
  }

  /** One log line per attempt; returns what the client gets. */
  private report(error: unknown, attempt: AttemptFields): Error {
    if (error instanceof RecordedFailure) {
      this.audit.failed(error.code, attempt);
      return toConversionException(error.code);
    }
    const exception =
      error instanceof TempAreaUnavailableError
        ? new TempAreaUnavailableException(error.errorCode)
        : (error as Error);
    this.audit.rejected(exception, attempt);
    return exception;
  }

  private async convertAndRecord(
    attempt: AttemptFields,
    files: TempPair,
    { source, target, inputSize, save, options }: ReceivedInput,
  ): Promise<FinishedTransformation> {
    const { transformationId: id, userId, type } = attempt;
    Object.assign(attempt, { sourceFormat: source, targetFormat: target, inputSize });
    const converter = this.registry.find(type, source, target);
    if (!converter) {
      throw new UnsupportedFormatException();
    }
    const startedAt = new Date();
    const started = performance.now();
    const outcome = await this.convert(converter, files, options);
    // Not from the wall clock, which may be moved while the conversion runs.
    const durationMs = Math.round(performance.now() - started);
    attempt.durationMs = durationMs;
    const storage: StagedResult =
      outcome.ok && save
        ? await this.stageForSaving(attempt, files.outputPath)
        : { status: StorageStatus.NotRequested };
    try {
      await this.record({
        id,
        userId,
        type,
        sourceFormat: source,
        targetFormat: target,
        inputSize,
        startedAt,
        completedAt: new Date(startedAt.getTime() + durationMs),
        durationMs,
        result: outcome.ok ? { outputSize: outcome.size } : { errorCode: outcome.code },
        storage,
      });
    } catch (error) {
      // A lost answer may hide a written row: the worker saves the copy, or removeAbandonedCopies drops it.
      if (storage.status === StorageStatus.Pending && !this.database.isUnavailable(error)) {
        await this.staging.remove(storage.key);
      }
      if (outcome.ok) await outcome.file.close();
      throw error instanceof InvalidSessionException
        ? error
        : new HistoryUnavailableException(errorCodeOf(error));
    }
    if (!outcome.ok) {
      if (outcome.causeCode) attempt.causeCode = outcome.causeCode;
      throw new RecordedFailure(outcome.code);
    }
    const { contentType, extension, size, width, height, file } = outcome;
    const dimensions = width !== undefined && height !== undefined ? { width, height } : {};
    const saveStatus = storage.status;
    this.audit.succeeded({ ...attempt, outputSize: size, ...dimensions, saveStatus });
    return {
      id,
      contentType,
      extension,
      size,
      stream: file.createReadStream(),
      saveStatus,
    };
  }

  /** A lost copy does not lose the conversion. */
  private async stageForSaving(attempt: AttemptFields, outputPath: string): Promise<StagedResult> {
    const key = randomUUID();
    try {
      await this.staging.put(key, outputPath);
      return { status: StorageStatus.Pending, key };
    } catch (error) {
      const errorCode =
        error instanceof ResultStorageUnavailableError ? error.errorCode : errorCodeOf(error);
      this.audit.saveFailed(attempt, errorCode ?? 'unknown');
      return { status: StorageStatus.Error, code: 'staging_failed' };
    }
  }

  private async convert(
    converter: Converter,
    { inputPath, outputPath }: TempPair,
    options: ConversionOptions | undefined,
  ): Promise<OpenedOutcome> {
    let outcome: ConversionOutcome;
    try {
      const signal = AbortSignal.timeout(this.settings.timeoutMs);
      outcome = await converter.convert({ inputPath, outputPath, signal, options });
    } catch (error) {
      throw error instanceof ConversionPoolBusyError ? new ConversionBusyException() : error;
    }
    if (!outcome.ok) {
      return outcome;
    }
    try {
      return { ...outcome, file: await open(outputPath, 'r') };
    } catch (error) {
      return { ok: false, code: 'temp_area_unavailable', causeCode: errorCodeOf(error) };
    }
  }

  /** Course 4.2.0: no history row, no result. */
  private async record(row: NewTransformation): Promise<void> {
    const recorded = await this.history.record(row);
    if (!recorded) {
      // Blocked or being deleted since the guard let the request in.
      throw new InvalidSessionException();
    }
  }
}
