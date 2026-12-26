import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { context, SpanKind, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import {
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';

import { AppLogger } from '@/core/logging/app-logger';
import { buildInstrumentations } from '@/core/telemetry/build-instrumentations';
import { UrlRedactionProcessor } from '@/core/telemetry/url-redaction.processor';

const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({
  spanProcessors: [new UrlRedactionProcessor(), new SimpleSpanProcessor({ exporter })],
});
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
trace.setGlobalTracerProvider(provider);

describe('Trace of a request (e2e)', () => {
  let app: NestFastifyApplication;
  let unregister: () => void;
  let baseUrl: string;

  beforeAll(async () => {
    unregister = registerInstrumentations({ instrumentations: buildInstrumentations() });
    // Required only now: a module loaded before the instrumentation is not patched.
    const { createTestApp } = jest.requireActual<typeof import('../../support/create-test-app')>(
      '../../support/create-test-app',
    );
    app = await createTestApp();
    app.useLogger(AppLogger.create('production'));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  beforeEach(() => exporter.reset());
  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
    unregister?.();
    await provider.shutdown();
    trace.disable();
    context.disable();
  });

  async function request(path: string, init?: RequestInit) {
    const written: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      jest.spyOn(stream, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });
    }
    const response = await fetch(`${baseUrl}${path}`, init);
    await response.text();
    jest.restoreAllMocks();
    return { status: response.status, output: written.join('') };
  }

  async function serverSpan(): Promise<ReadableSpan> {
    // The server span ends after the response is flushed.
    for (;;) {
      const span = exporter.getFinishedSpans().find((s) => s.kind === SpanKind.SERVER);
      if (span) return span;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  it('server span has the route template, hides query values and shares traceId with the log', async () => {
    const { status, output } = await request(
      '/users/3f8a2c1e-1111-4222-8333-944455556666/deletion-status?x=topsecret',
    );
    const span = await serverSpan();

    expect(status).toBe(401);
    expect(span.attributes['http.route']).toBe('/users/:userId/deletion-status');
    expect(JSON.stringify(exporter.getFinishedSpans().map((s) => s.attributes))).not.toContain(
      'topsecret',
    );
    expect(output).toContain(`"traceId":"${span.spanContext().traceId}"`);
  });
});
