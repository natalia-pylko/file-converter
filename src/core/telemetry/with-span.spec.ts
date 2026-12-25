import { SpanStatusCode, trace } from '@opentelemetry/api';

import { useInMemoryTracing } from '../../../test/support/in-memory-tracing';
import { withSpan } from './with-span';

describe('withSpan', () => {
  const tracing = useInMemoryTracing();

  it('returns the result and ends the span with its attributes', async () => {
    await expect(withSpan('work', { 'work.kind': 'a' }, () => Promise.resolve(42))).resolves.toBe(
      42,
    );

    const [span] = tracing.exporter.getFinishedSpans();
    expect(span.name).toBe('work');
    expect(span.attributes).toEqual({ 'work.kind': 'a' });
    expect(span.status.code).not.toBe(SpanStatusCode.ERROR);
  });

  it('rethrows the same error and ends the span as an error with the exception', async () => {
    const error = new Error('boom');

    await expect(
      withSpan('work', {}, async () => {
        await Promise.resolve();
        throw error;
      }),
    ).rejects.toBe(error);

    const [span] = tracing.exporter.getFinishedSpans();
    expect(span.status.code).toBe(SpanStatusCode.ERROR);
    expect(span.events.map((event) => event.name)).toEqual(['exception']);
  });

  it('is the parent of spans started inside it', async () => {
    await withSpan('outer', {}, () => {
      trace.getTracer('test').startSpan('inner').end();
      return Promise.resolve();
    });

    const spans = tracing.exporter.getFinishedSpans();
    const outer = spans.find((span) => span.name === 'outer')!;
    const inner = spans.find((span) => span.name === 'inner')!;
    expect(inner.parentSpanContext?.spanId).toBe(outer.spanContext().spanId);
  });
});
