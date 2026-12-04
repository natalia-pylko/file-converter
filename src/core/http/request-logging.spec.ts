import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import Fastify from 'fastify';

import { requestContext } from '@/core/logging/request-context';

import { accessEvent, pathOf, registerRequestLogging } from './request-logging';

describe('request logging', () => {
  it('drops the query string from the path', () => {
    expect(pathOf('/auth/confirm?token=secret')).toBe('/auth/confirm');
    expect(pathOf('/health')).toBe('/health');
  });

  it('builds an access event: readable message plus separate fields', () => {
    expect(accessEvent('POST', '/auth/register?x=1', 201, 104.6, 'req-1')).toEqual({
      message: 'POST /auth/register 201 105ms reqId=req-1',
      method: 'POST',
      path: '/auth/register',
      status: 201,
      durationMs: 105,
      requestId: 'req-1',
    });
  });
});

describe('registerRequestLogging', () => {
  type Hook = (request: object, reply: object, done: () => void) => void;

  /** Fake Fastify instance that just remembers the registered hooks. */
  function setup() {
    const hooks: Record<string, Hook> = {};
    const fastify = { addHook: (name: string, hook: Hook) => (hooks[name] = hook) };
    const app = { getHttpAdapter: () => ({ getInstance: () => fastify }) };
    registerRequestLogging(app as unknown as NestFastifyApplication);
    return hooks;
  }

  afterEach(() => jest.restoreAllMocks());

  it('onRequest puts the request id into the response header', () => {
    const reply = { header: jest.fn() };
    const done = jest.fn();

    setup().onRequest({ id: 'req-1' }, reply, done);

    expect(reply.header).toHaveBeenCalledWith('x-request-id', 'req-1');
    expect(done).toHaveBeenCalled();
  });

  it('onResponse writes the access line', () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const done = jest.fn();

    setup().onResponse(
      { method: 'GET', url: '/health?x=1', id: 'req-1' },
      { statusCode: 200, elapsedTime: 2.4 },
      done,
    );

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'GET /health 200 2ms reqId=req-1', status: 200 }),
    );
    expect(done).toHaveBeenCalled();
  });
});

describe('request context', () => {
  type Hook = (request: object, reply: object, done: () => void) => void;

  it('preHandler runs the rest of the request inside the context', () => {
    const hooks: Record<string, Hook> = {};
    const fastify = { addHook: (name: string, hook: Hook) => (hooks[name] = hook) };
    registerRequestLogging({
      getHttpAdapter: () => ({ getInstance: () => fastify }),
    } as unknown as NestFastifyApplication);

    let seen: string | undefined;
    hooks.preHandler({ id: 'req-1' }, {}, () => (seen = requestContext.requestId()));

    expect(seen).toBe('req-1');
    expect(requestContext.requestId()).toBeUndefined();
  });

  it('real Fastify: keeps the id after a parsed body and an await in the handler', async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const fastify = Fastify({ genReqId: () => 'req-42' });
    registerRequestLogging({
      getHttpAdapter: () => ({ getInstance: () => fastify }),
    } as unknown as NestFastifyApplication);
    fastify.post('/echo', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { requestId: requestContext.requestId() };
    });

    const response = await fastify.inject({ method: 'POST', url: '/echo', payload: { a: 1 } });

    expect(response.json()).toEqual({ requestId: 'req-42' });
    await fastify.close();
    jest.restoreAllMocks();
  });
});
