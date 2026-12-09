import Redis from 'ioredis';

import { REDIS_CLIENT } from '@/core/redis/redis.constants';

import { ProviderOverride } from './create-test-app';

export function deadRedisOverride(): ProviderOverride {
  const client = new Redis({
    port: 1,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  // The test expects the outage: no "Unhandled error event" noise.
  client.on('error', () => undefined);
  return { provide: REDIS_CLIENT, useValue: client };
}
