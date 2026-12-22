import { randomUUID } from 'node:crypto';
import { type FileHandle, open } from 'node:fs/promises';

import { Injectable } from '@nestjs/common';

import { errorCodeOf } from '@/core/logging/error-code';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';

import { ConversionPoolBusyError } from './conversion-pool-busy.error';
import { ConverterRegistry } from './converter.registry';
import type { ConversionOutcome, Converter } from './converter.types';
import { TempAreaUnavailableError } from './temp/temp-area-unavailable.error';
import { TempFiles } from './temp/temp-files';
import type { TempPair } from './temp/temp-files.types';
import { toConversionException } from './to-conversion-exception';
import type { TransformationType } from './transformation-type.enum';
import {
  ConversionBusyException,
  HistoryUnavailableException,
  TempAreaUnavailableException,
  UnsupportedFormatException,
} from './transformations.exceptions';
import { TransformationsRepository } from './transformations.repository';
import { TransformationsSettings } from './transformations.settings';
import type {
  FinishedTransformation,
  NewTransformation,
  ReceivedInput,
} from './transformations.types';

/** A converted file, already open: it cannot disappear between the history row and the answer. */
type OpenedOutcome =
  | (Extract<ConversionOutcome, { ok: true }> & { file: FileHandle })
  | Extract<ConversionOutcome, { ok: false }>;

/** Course 4.2.0: the same way for every kind of file — receive, convert, record, only then answer. */
@Injectable()
export class TransformationRunner {
  constructor(
    private readonly registry: ConverterRegistry,
    private readonly temp: TempFiles,
    private readonly history: TransformationsRepository,
    private readonly settings: TransformationsSettings,
  ) {}

  /** The temporary files are gone after any failure and, on success, when the result stream closes. */
  async run(
    userId: string,
    type: TransformationType,
    receive: (inputPath: string) => Promise<ReceivedInput>,
  ): Promise<FinishedTransformation> {
    let files: TempPair | undefined;
    try {
      const pair = await this.temp.create();
      files = pair;
      const finished = await this.process(userId, type, pair, await receive(pair.inputPath));
      finished.stream.once('close', () => void pair.dispose());
      return finished;
    } catch (error) {
      await files?.dispose();
      if (error instanceof TempAreaUnavailableError) {
        throw new TempAreaUnavailableException(error.errorCode);
      }
      throw error;
    }
  }

  private async process(
    userId: string,
    type: TransformationType,
    files: TempPair,
    { source, target, inputSize }: ReceivedInput,
  ): Promise<FinishedTransformation> {
    const converter = this.registry.find(type, source, target);
    if (!converter) {
      throw new UnsupportedFormatException();
    }
    const id = randomUUID();
    const startedAt = new Date();
    const started = performance.now();
    const outcome = await this.convert(converter, files);
    // Not from the wall clock, which may be moved while the conversion runs.
    const durationMs = Math.round(performance.now() - started);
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
      });
    } catch (error) {
      if (outcome.ok) await outcome.file.close();
      throw error;
    }
    if (!outcome.ok) {
      throw toConversionException(outcome.code);
    }
    const { contentType, extension, size, file } = outcome;
    return { id, contentType, extension, size, stream: file.createReadStream() };
  }

  private async convert(
    converter: Converter,
    { inputPath, outputPath }: TempPair,
  ): Promise<OpenedOutcome> {
    let outcome: ConversionOutcome;
    try {
      const signal = AbortSignal.timeout(this.settings.timeoutMs);
      outcome = await converter.convert({ inputPath, outputPath, signal });
    } catch (error) {
      throw error instanceof ConversionPoolBusyError ? new ConversionBusyException() : error;
    }
    if (!outcome.ok) {
      return outcome;
    }
    try {
      return { ...outcome, file: await open(outputPath, 'r') };
    } catch {
      return { ok: false, code: 'temp_area_unavailable' };
    }
  }

  /** Course 4.2.0: no history row, no result. */
  private async record(row: NewTransformation): Promise<void> {
    let recorded: boolean;
    try {
      recorded = await this.history.record(row);
    } catch (error) {
      throw new HistoryUnavailableException(errorCodeOf(error));
    }
    if (!recorded) {
      // Blocked or being deleted since the guard let the request in.
      throw new InvalidSessionException();
    }
  }
}
