import { NestFastifyApplication } from '@nestjs/platform-fastify';
import Fastify from 'fastify';

import type { Config } from '@/core/config/config.types';

import { registerSecurityHeaders } from './security-headers';

describe('registerSecurityHeaders', () => {
  const answerIn = async (nodeEnv: Config['NODE_ENV'], cacheControl?: string) => {
    const fastify = Fastify();
    registerSecurityHeaders(
      {
        getHttpAdapter: () => ({ getInstance: () => fastify }),
      } as unknown as NestFastifyApplication,
      nodeEnv,
    );
    fastify.get('/', (_request, reply) => {
      if (cacheControl) {
        void reply.header('Cache-Control', cacheControl);
      }
      return reply.send('ok');
    });
    const response = await fastify.inject({ method: 'GET', url: '/' });
    await fastify.close();
    return response.headers;
  };

  it('production: no caching, no type guessing, HTTPS only for a year', async () => {
    expect(await answerIn('production')).toMatchObject({
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'strict-transport-security': 'max-age=31536000',
    });
  });

  it.each(['development', 'test'] as const)('%s: the API runs over http, no HSTS', async (env) => {
    const headers = await answerIn(env);

    expect(headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
    expect(headers['strict-transport-security']).toBeUndefined();
  });

  it('the value of a handler wins', async () => {
    const headers = await answerIn('production', 'private, max-age=300');

    expect(headers['cache-control']).toBe('private, max-age=300');
  });
});
