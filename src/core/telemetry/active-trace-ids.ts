import { isSpanContextValid, trace } from '@opentelemetry/api';

/** Ids of the current span, so a log line can be found next to its trace; undefined without telemetry. */
export function activeTraceIds(): { traceId: string; spanId: string } | undefined {
  const spanContext = trace.getActiveSpan()?.spanContext();
  if (!spanContext || !isSpanContextValid(spanContext)) return undefined;
  return { traceId: spanContext.traceId, spanId: spanContext.spanId };
}
