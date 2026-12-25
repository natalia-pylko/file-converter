import { INVALID_SPAN_CONTEXT, context, trace } from '@opentelemetry/api';

import { startInMemoryTracing } from '../../../test/support/in-memory-tracing';
import { activeTraceIds } from './active-trace-ids';

describe('activeTraceIds', () => {
  it('is undefined without telemetry', () => {
    expect(activeTraceIds()).toBeUndefined();
  });

  describe('with a tracer', () => {
    const tracing = startInMemoryTracing();
    afterAll(() => tracing.stop());

    it('gives the ids of the current span', () => {
      tracing.tracer.startActiveSpan('work', (span) => {
        const { traceId, spanId } = span.spanContext();
        expect(activeTraceIds()).toEqual({ traceId, spanId });
        span.end();
      });
    });

    it('is undefined outside a span', () => {
      expect(activeTraceIds()).toBeUndefined();
    });

    it('is undefined for an invalid span context', () => {
      const invalid = trace.setSpan(context.active(), trace.wrapSpanContext(INVALID_SPAN_CONTEXT));
      context.with(invalid, () => expect(activeTraceIds()).toBeUndefined());
    });
  });
});
