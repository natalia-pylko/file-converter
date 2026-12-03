import { FastifyAdapter } from '@nestjs/platform-fastify';

import { createFastifyAdapter } from './create-fastify-adapter';

describe('createFastifyAdapter', () => {
  it.each(['', '1', '10.0.0.0/8'])('creates the adapter with TRUST_PROXY=%j', (trustProxy) => {
    expect(createFastifyAdapter({ trustProxy })).toBeInstanceOf(FastifyAdapter);
  });

  it.each(['true', '0', 'nginx'])('names TRUST_PROXY when the value is %j', (trustProxy) => {
    expect(() => createFastifyAdapter({ trustProxy })).toThrow(
      `Invalid TRUST_PROXY: "${trustProxy}"`,
    );
  });
});
