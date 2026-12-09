import { Logger } from '@nestjs/common';
import Redis from 'ioredis';

import { errorCodeOf } from '@/core/logging/error-code';

const logger = new Logger('Redis');

// No offline queue: while Redis is down a command fails at once instead of hanging the request.
export async function connectRedis(url: string): Promise<Redis> {
  const client = new Redis(url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
  });
  logConnectionChanges(client);

  try {
    await client.connect();
  } catch (error) {
    // Otherwise ioredis keeps reconnecting in the background and the process never exits.
    client.disconnect();
    throw error;
  }
  return client;
}

export async function closeRedis(client: Redis): Promise<void> {
  if (client.status === 'ready') {
    await client.quit();
  } else {
    client.disconnect();
  }
}

// ioredis emits `error` on every reconnect attempt: log once per outage.
function logConnectionChanges(client: Redis): void {
  let down = false;
  client.on('error', (error: unknown) => {
    if (!down) {
      down = true;
      logger.warn({ message: 'Redis connection lost', errorCode: errorCodeOf(error) });
    }
  });
  client.on('ready', () => {
    if (down) {
      down = false;
      logger.log({ message: 'Redis connection restored' });
    }
  });
}
