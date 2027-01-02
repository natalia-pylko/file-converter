import { Logger } from '@nestjs/common';
import Redis from 'ioredis';

import { errorCodeOrName } from '@/core/logging/error-code';

const logger = new Logger('Redis');

export const REDIS_COMMAND_TIMEOUT_MS = 1000;

// No offline queue and a command timeout: a down or stalled Redis gives a 503, never a hanging request.
export async function connectRedis(url: string): Promise<Redis> {
  const client = new Redis(url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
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
// A failed first connect is not "lost": connectRedis throws and startup reports it.
function logConnectionChanges(client: Redis): void {
  let connected = false;
  let down = false;
  client.on('error', (error: unknown) => {
    if (connected && !down) {
      down = true;
      logger.warn({ message: 'Redis connection lost', errorCode: errorCodeOrName(error) });
    }
  });
  client.on('ready', () => {
    if (down) {
      logger.log({ message: 'Redis connection restored' });
    }
    connected = true;
    down = false;
  });
}
