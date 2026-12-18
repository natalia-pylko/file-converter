import { FastifyAdapter } from '@nestjs/platform-fastify';

import { createFastifyAdapter } from './create-fastify-adapter';

describe('createFastifyAdapter', () => {
  it.each(['', '1', '10.0.0.0/8'])('creates the adapter with TRUST_PROXY=%j', (trustProxy) => {
    expect(createFastifyAdapter({ trustProxy })).toBeInstanceOf(FastifyAdapter);
  });

  it('routes a path param longer than the Fastify default of 100 to the handler', async () => {
    const adapter = createFastifyAdapter({ trustProxy: '' });
    const instance = adapter.getInstance();
    instance.get('/items/:id', (request) => (request.params as { id: string }).id.length);
    await instance.ready();

    const long = await instance.inject({ method: 'GET', url: `/items/${'x'.repeat(200)}` });

    expect(long.statusCode).toBe(200);
    expect(long.body).toBe('200');
  });

  it.each(['true', '0', 'nginx'])('names TRUST_PROXY when the value is %j', (trustProxy) => {
    expect(() => createFastifyAdapter({ trustProxy })).toThrow(
      `Invalid TRUST_PROXY: "${trustProxy}"`,
    );
  });
});
