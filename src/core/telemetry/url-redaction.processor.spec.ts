import { ATTR_URL_FULL } from '@opentelemetry/semantic-conventions';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';

import { UrlRedactionProcessor } from './url-redaction.processor';

describe('UrlRedactionProcessor', () => {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new UrlRedactionProcessor(), new SimpleSpanProcessor({ exporter })],
  });
  const tracer = provider.getTracer('test');

  beforeEach(() => exporter.reset());
  afterAll(() => provider.shutdown());

  it('hides the query values of url.full set at the start, as Nest does', () => {
    tracer
      .startSpan('nest handler', {
        attributes: { [ATTR_URL_FULL]: '/users?searchBy=email&q=alice@example.com' },
      })
      .end();

    const [span] = exporter.getFinishedSpans();
    expect(span.attributes[ATTR_URL_FULL]).toBe('/users?searchBy=REDACTED&q=REDACTED');
  });

  it('leaves spans without url.full as they are', () => {
    tracer.startSpan('sql', { attributes: { 'db.system.name': 'postgresql' } }).end();

    const [span] = exporter.getFinishedSpans();
    expect(span.attributes).toEqual({ 'db.system.name': 'postgresql' });
  });
});
