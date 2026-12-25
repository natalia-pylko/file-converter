import { HttpException, Injectable, Logger } from '@nestjs/common';
import { trace } from '@opentelemetry/api';

import { errorCodeOf } from '@/core/logging/error-code';
import type { ErrorResponseDto } from '@/core/http/errors/error-response.dto';

import { type AttemptOutcome, attemptAttributes } from './attempt-attributes';
import { TransformationsMetrics } from './transformations.metrics';
import type { AttemptFields } from './transformations.types';

const UNEXPECTED = 'internal_error';
/** Not the document's fault: someone has to look at the service. */
const SERVICE_FAILURES = ['timeout', 'temp_area_unavailable', 'converter_unavailable', UNEXPECTED];

/** Course 1.5: every attempt once; never the content, the file name, a path or a library message. */
@Injectable()
export class TransformationsAudit {
  private readonly logger = new Logger('Transformations');

  constructor(private readonly metrics: TransformationsMetrics) {}

  succeeded(fields: AttemptFields): void {
    this.measure('success', fields);
    this.logger.log({
      message: `Conversion ${pairOf(fields)} succeeded in ${fields.durationMs} ms`,
      event: 'transformation_succeeded',
      result: 'success',
      ...fields,
    });
  }

  /** The conversion ran and failed; the history has the same code. */
  failed(errorCode: string, fields: AttemptFields): void {
    this.measure('error', fields, errorCode);
    this.logger[SERVICE_FAILURES.includes(errorCode) ? 'error' : 'warn']({
      message: `Conversion ${pairOf(fields)} failed: ${errorCode}`,
      event: 'transformation_failed',
      result: 'error',
      errorCode,
      ...fields,
    });
  }

  /** The conversion goes on; only its copy for the storage is lost. */
  saveFailed(fields: AttemptFields, errorCode: string): void {
    trace.getActiveSpan()?.setAttribute('transformation.save_failed', true);
    this.logger.error({
      message: `Conversion ${pairOf(fields)}: the result was not staged: ${errorCode}`,
      event: 'transformation_save_failed',
      result: 'error',
      errorCode,
      ...fields,
    });
  }

  /** No result and no history row: a wrong request, a full queue, an outage. */
  rejected(error: unknown, fields: AttemptFields): void {
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const errorCode =
      (error instanceof HttpException && (error.getResponse() as ErrorResponseDto).code) ||
      UNEXPECTED;
    const causeCode = errorCodeOf(error);
    this.measure('rejected', fields, errorCode);
    this.logger[status >= 500 ? 'error' : 'warn']({
      message: `Conversion rejected: ${errorCode}`,
      event: 'transformation_rejected',
      result: 'rejected',
      errorCode,
      ...(causeCode !== undefined && { causeCode }),
      ...fields,
    });
  }

  /** The metric and the attempt span get the same attributes. */
  private measure(outcome: AttemptOutcome, fields: AttemptFields, errorCode?: string): void {
    this.metrics.record(outcome, fields, errorCode);
    trace.getActiveSpan()?.setAttributes(attemptAttributes(outcome, fields, errorCode));
  }
}

const pairOf = ({ sourceFormat, targetFormat }: AttemptFields): string =>
  `${sourceFormat} → ${targetFormat}`;
