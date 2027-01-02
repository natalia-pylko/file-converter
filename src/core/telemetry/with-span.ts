import { HttpException } from '@nestjs/common';
import { type Attributes, type Span, SpanStatusCode, trace } from '@opentelemetry/api';

import { errorCodeOrName } from '@/core/logging/error-code';

import { SERVICE_NAME } from './telemetry.constants';

/** A span around one application operation; spans started inside become its children. */
export function withSpan<T>(
  name: string,
  attributes: Attributes,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return trace.getTracer(SERVICE_NAME).startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await fn(span);
    } catch (error) {
      markFailed(span, error);
      throw error;
    } finally {
      // An unended span is never exported and breaks the trace.
      span.end();
    }
  });
}

/** A 4xx is the client's mistake, not a failure of the operation; a message may quote input, so only the code. */
function markFailed(span: Span, error: unknown): void {
  if (error instanceof HttpException && error.getStatus() < 500) return;
  span.recordException({ name: errorCodeOrName(error) });
  span.setStatus({ code: SpanStatusCode.ERROR });
}
