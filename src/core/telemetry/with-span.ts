import { type Attributes, type Span, SpanStatusCode, trace } from '@opentelemetry/api';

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
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      // An unended span is never exported and breaks the trace.
      span.end();
    }
  });
}
