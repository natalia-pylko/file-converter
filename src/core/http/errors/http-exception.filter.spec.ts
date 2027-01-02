import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { context, SpanStatusCode } from '@opentelemetry/api';
import { RPCType, setRPCMetadata } from '@opentelemetry/core';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { DatabaseUnavailableException } from '@/core/database/database-unavailable.exception';

import { useInMemoryTracing } from '../../../../test/support/in-memory-tracing';
import { HttpExceptionFilter } from './http-exception.filter';
import { RetryAfterException } from './retry-after.exception';

describe('HttpExceptionFilter', () => {
  const dbConfig: Record<string, unknown> = { POSTGRES_HOST: '10.0.0.5', POSTGRES_PORT: 5432 };
  const filter = new HttpExceptionFilter(
    new DatabaseOutageCheck({
      get: (key: string) => dbConfig[key],
    } as unknown as ConfigService),
  );
  const request = { method: 'POST', url: '/auth/register?debug=1', id: 'req-1' };
  const reply = { header: jest.fn() };

  const host = {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => reply }),
  } as unknown as ArgumentsHost;

  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;
  let baseCatch: jest.SpyInstance;

  beforeEach(() => {
    reply.header.mockClear();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    // The response itself is built by Nest's BaseExceptionFilter; here we only check delegation.
    baseCatch = jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('logs a 4xx as a warning with validation messages and without the query string', () => {
    const exception = new BadRequestException([
      'email must be a valid email address',
      'password too short',
    ]);

    filter.catch(exception, host);

    expect(warn).toHaveBeenCalledWith({
      message:
        'POST /auth/register -> 400: email must be a valid email address; password too short reqId=req-1',
      method: 'POST',
      path: '/auth/register',
      status: 400,
      reason: 'email must be a valid email address; password too short',
      requestId: 'req-1',
    });
    expect(baseCatch).toHaveBeenCalledWith(exception, host);
  });

  it('uses the exception message when there is no message array', () => {
    filter.catch(new ConflictException('Email is already registered'), host);

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'POST /auth/register -> 409: Email is already registered reqId=req-1',
        status: 409,
      }),
    );
  });

  it('sets Retry-After for a RetryAfterException before Nest sends the 429', () => {
    const exception = new RetryAfterException('Try again later', 42);

    filter.catch(exception, host);

    expect(reply.header).toHaveBeenCalledWith('Retry-After', 42);
    expect(reply.header.mock.invocationCallOrder[0]).toBeLessThan(
      baseCatch.mock.invocationCallOrder[0],
    );
  });

  it('sets no Retry-After for other errors', () => {
    filter.catch(new ConflictException('Email is already registered'), host);

    expect(reply.header).not.toHaveBeenCalled();
  });

  it('logs an unknown error as a 500 error without leaking its message', () => {
    filter.catch(new Error('password=Secret123 leaked in driver error'), host);

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        reason: 'Internal server error',
        errorName: 'Error',
      }),
      expect.stringMatching(/^Error\n\s+at /),
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain('Secret123');
    expect(warn).not.toHaveBeenCalled();
  });

  it('turns a DB outage into 503 and logs only the error code', () => {
    const outage = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), {
      code: 'ECONNREFUSED',
      port: 5432,
    });

    filter.catch(outage, host);

    expect(baseCatch).toHaveBeenCalledWith(expect.any(DatabaseUnavailableException), host);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        errorCode: 'ECONNREFUSED',
      }),
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain('10.0.0.5');
  });

  it('keeps a network error of another service (SMTP port) a 500', () => {
    const smtpDown = Object.assign(new Error('connect ECONNREFUSED'), {
      code: 'ECONNREFUSED',
      port: 587,
    });

    filter.catch(smtpDown, host);

    const [sent] = baseCatch.mock.calls[0] as [HttpException];
    expect(sent.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(sent.getResponse()).toEqual({ statusCode: 500, message: 'Internal server error' });
  });

  describe('the active span', () => {
    const tracing = useInMemoryTracing();

    function catchInSpan(caught: unknown) {
      tracing.tracer().startActiveSpan('request', (span) => {
        filter.catch(caught, host);
        span.end();
      });
      return tracing.exporter.getFinishedSpans()[0];
    }

    it('gets an exception event with the code for a 500', () => {
      const span = catchInSpan(Object.assign(new Error('secret'), { code: 'E_BROKEN' }));

      expect(span.status.code).toBe(SpanStatusCode.ERROR);
      expect(span.events.map((event) => event.attributes)).toEqual([
        { 'exception.type': 'E_BROKEN' },
      ]);
    });

    it('gets no event for a 400', () => {
      const span = catchInSpan(new BadRequestException('bad'));

      expect(span.events).toEqual([]);
      expect(span.status.code).not.toBe(SpanStatusCode.ERROR);
    });

    it('gets no event for a non-Nest error answered with a 4xx', () => {
      const span = catchInSpan(Object.assign(new Error('too large'), { statusCode: 413 }));

      expect(span.events).toEqual([]);
    });

    it('puts the event on the HTTP server span from the context, not on the active child', () => {
      tracing.tracer().startActiveSpan('server', (server) => {
        const ctx = setRPCMetadata(context.active(), { type: RPCType.HTTP, span: server });
        context.with(ctx, () => {
          tracing.tracer().startActiveSpan('handler', (handler) => {
            filter.catch(Object.assign(new Error('secret'), { code: 'E_BROKEN' }), host);
            handler.end();
          });
        });
        server.end();
      });
      const spans = tracing.exporter.getFinishedSpans();
      const byName = (name: string) => spans.find((span) => span.name === name)!;

      expect(byName('server').events.map((event) => event.attributes)).toEqual([
        { 'exception.type': 'E_BROKEN' },
      ]);
      expect(byName('handler').events).toEqual([]);
    });

    it('is optional: a 500 without a span is answered as usual', () => {
      expect(() => filter.catch(new Error('boom'), host)).not.toThrow();
      expect(baseCatch).toHaveBeenCalledTimes(1);
    });
  });
});
