import { FastifyOtelInstrumentation } from '@fastify/otel';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';

import {
  buildInstrumentations,
  isUntracedPath,
  redisStatement,
  withoutClientDetails,
} from './build-instrumentations';

describe('buildInstrumentations', () => {
  const instrumentations = buildInstrumentations();
  afterAll(() => instrumentations.forEach((i) => i.disable()));

  it('enables only HTTP, Fastify, PostgreSQL, Redis and Nest', () => {
    expect(instrumentations.map((i) => i.instrumentationName).sort()).toEqual([
      '@fastify/otel',
      '@opentelemetry/instrumentation-http',
      '@opentelemetry/instrumentation-ioredis',
      '@opentelemetry/instrumentation-nestjs-core',
      '@opentelemetry/instrumentation-pg',
    ]);
  });

  it('keeps SQL parameter values out of spans', () => {
    const pg = instrumentations.find((i) => i instanceof PgInstrumentation)!;
    expect(pg.getConfig()).toMatchObject({
      enhancedDatabaseReporting: false,
      requireParentSpan: true,
    });
  });

  it('records only the Redis command name', () => {
    const redis = instrumentations.find((i) => i instanceof IORedisInstrumentation)!;
    expect(redis.getConfig()).toMatchObject({ dbStatementSerializer: redisStatement });
    expect(redisStatement('set', ['login:a@b.c', 'secret'])).toBe('set');
  });
});

describe('request hooks', () => {
  const instrumentations = buildInstrumentations();
  afterAll(() => instrumentations.forEach((i) => i.disable()));

  function hookOf<T>(type: new (...args: never[]) => T): (...args: unknown[]) => void {
    const found = instrumentations.find((i) => i instanceof type)!;
    return (found.getConfig() as { requestHook: (...args: unknown[]) => void }).requestHook;
  }

  function fakeSpan(): { attributes: Record<string, unknown>; setAttribute: jest.Mock } {
    const attributes: Record<string, unknown> = {};
    return {
      attributes,
      setAttribute: jest.fn((key: string, value: unknown) => (attributes[key] = value)),
    };
  }

  it('HTTP span gets the query names without values', () => {
    const span = fakeSpan();
    hookOf(HttpInstrumentation)(span, { url: '/users?searchBy=email&q=alice@example.com' });

    expect(span.attributes).toEqual({ 'url.query': 'searchBy=REDACTED&q=REDACTED' });
  });

  it('HTTP span gets no client IP or User-Agent', () => {
    const http = instrumentations.find((i) => i instanceof HttpInstrumentation)!;
    const hook = http.getConfig().startIncomingSpanHook!;
    const attributes = hook({ headers: { 'user-agent': 'curl/8' } } as never);

    expect(attributes).toEqual({
      'client.address': undefined,
      'client.port': undefined,
      'network.peer.address': undefined,
      'network.peer.port': undefined,
      'user_agent.original': undefined,
    });
  });

  it('HTTP span without a query is left as is', () => {
    const span = fakeSpan();
    hookOf(HttpInstrumentation)(span, { url: '/users' });

    expect(span.attributes).toEqual({});
  });

  it('Fastify span gets the request id and the path without the query', () => {
    const span = fakeSpan();
    hookOf(FastifyOtelInstrumentation)(span, { id: 'req-1', url: '/users?q=alice@example.com' });

    expect(span.attributes).toEqual({ 'app.request_id': 'req-1', 'url.path': '/users' });
  });
});

describe('withoutClientDetails', () => {
  it('the SDK drops the values the HTTP instrumentation had set', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    // instrumentation-http merges the hook result over its own attributes with Object.assign.
    const attributes = Object.assign(
      {
        'http.request.method': 'GET',
        'client.address': '203.0.113.7',
        'user_agent.original': 'curl/8',
      },
      withoutClientDetails(),
    );

    provider.getTracer('test').startSpan('GET', { attributes }).end();

    expect(exporter.getFinishedSpans()[0].attributes).toEqual({ 'http.request.method': 'GET' });
    await provider.shutdown();
  });
});

describe('isUntracedPath', () => {
  it.each(['/health/live', '/health/ready', '/health/live?x=1'])('skips %s', (url) => {
    expect(isUntracedPath(url)).toBe(true);
  });

  it.each(['/api/convert', '/health', undefined])('traces %s', (url) => {
    expect(isUntracedPath(url)).toBe(false);
  });
});
