import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { SpanStatusCode } from '@opentelemetry/api';

import { useInMemoryTracing } from '../../../test/support/in-memory-tracing';
import { recordSpanError } from './record-span-error';

describe('recordSpanError', () => {
  const tracing = useInMemoryTracing();

  function record(error: unknown) {
    const span = tracing.tracer().startSpan('work');
    const recorded = recordSpanError(span, error);
    span.end();
    return { recorded, span: tracing.exporter.getFinishedSpans()[0] };
  }

  it('ignores a 4xx HttpException', () => {
    const { recorded, span } = record(new BadRequestException('bad alice@example.com'));

    expect(recorded).toBe(false);
    expect(span.events).toEqual([]);
    expect(span.status.code).not.toBe(SpanStatusCode.ERROR);
  });

  it.each([
    [new ServiceUnavailableException('down'), 'ServiceUnavailableException'],
    [
      Object.assign(new Error('no user alice@example.com'), { code: 'ECONNREFUSED' }),
      'ECONNREFUSED',
    ],
  ])('records %s as an exception event with the code only', (error, type) => {
    const { recorded, span } = record(error);

    expect(recorded).toBe(true);
    expect(span.status).toEqual({ code: SpanStatusCode.ERROR });
    expect(span.events.map((event) => event.name)).toEqual(['exception']);
    expect(span.events[0].attributes).toEqual({ 'exception.type': type });
  });
});
