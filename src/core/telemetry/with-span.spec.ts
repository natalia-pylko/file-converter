import { HttpException } from '@nestjs/common';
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

  it('records only the error code, never the message or the stack', async () => {
    const error = Object.assign(new Error('no user alice@example.com'), { code: 'ECONNREFUSED' });

    await expect(withSpan('work', {}, () => Promise.reject(error))).rejects.toBe(error);

    const [span] = tracing.exporter.getFinishedSpans();
    expect(span.status).toEqual({ code: SpanStatusCode.ERROR });
    expect(span.events[0].attributes).toEqual({ 'exception.type': 'ECONNREFUSED' });
  });

  it.each([400, 429])('a client error %i is rethrown but not a span error', async (status) => {
    const error = new HttpException('rejected', status);

    await expect(withSpan('work', {}, () => Promise.reject(error))).rejects.toBe(error);

    const [span] = tracing.exporter.getFinishedSpans();
    expect(span.status.code).not.toBe(SpanStatusCode.ERROR);
    expect(span.events).toEqual([]);
  });

  it('a 5xx HttpException is a span error', async () => {
    await expect(
      withSpan('work', {}, () => Promise.reject(new HttpException('down', 503))),
    ).rejects.toBeInstanceOf(HttpException);

    const [span] = tracing.exporter.getFinishedSpans();
    expect(span.status.code).toBe(SpanStatusCode.ERROR);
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
