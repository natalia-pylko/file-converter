import { EventEmitter } from 'node:events';

import { Logger } from '@nestjs/common';
import Redis from 'ioredis';

import { closeRedis, connectRedis } from './redis.client';

// A fake client: events and status are enough to test our wiring, the real one runs in e2e.
class FakeRedis extends EventEmitter {
  static last: FakeRedis;
  static connectError?: Error;
  status = 'wait';
  connect = jest.fn(() => Promise.resolve());
  disconnect = jest.fn();
  quit = jest.fn(() => Promise.resolve('OK'));

  constructor(
    readonly url: string,
    readonly options: Record<string, unknown>,
  ) {
    super();
    FakeRedis.last = this;
    const error = FakeRedis.connectError;
    if (error) {
      FakeRedis.connectError = undefined;
      this.connect = jest.fn(() => Promise.reject(error));
    }
  }
}

jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn((url: string, options: Record<string, unknown>) => new FakeRedis(url, options)),
}));

describe('redis client', () => {
  let warn: jest.SpyInstance;
  let log: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('connects before returning, with commands failing fast while Redis is down', async () => {
    const client = await connectRedis('redis://localhost:6380');

    expect(client).toBe(FakeRedis.last);
    expect(FakeRedis.last.connect).toHaveBeenCalled();
    expect(FakeRedis.last.options).toMatchObject({
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 1000,
    });
  });

  it('stops reconnecting and rethrows when the first connect fails', async () => {
    const error = new Error('connect ECONNREFUSED');
    FakeRedis.connectError = error;

    await expect(connectRedis('redis://localhost:6380')).rejects.toBe(error);
    expect(FakeRedis.last.disconnect).toHaveBeenCalled();
  });

  it('logs an outage once, not on every reconnect, and logs the recovery', async () => {
    const client = (await connectRedis('redis://localhost:6380')) as unknown as FakeRedis;
    const error = Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
    client.emit('ready');

    client.emit('error', error);
    client.emit('error', error);
    client.emit('ready');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({
      message: 'Redis connection lost',
      errorCode: 'ECONNREFUSED',
    });
    expect(log).toHaveBeenCalledWith({ message: 'Redis connection restored' });
  });

  it('does not log a recovery on the first ready', async () => {
    const client = (await connectRedis('redis://localhost:6380')) as unknown as FakeRedis;

    client.emit('ready');

    expect(log).not.toHaveBeenCalled();
  });

  it('a failed first connect is not logged as a lost connection', async () => {
    const client = (await connectRedis('redis://localhost:6380')) as unknown as FakeRedis;

    client.emit('error', new Error('connect ECONNREFUSED'));

    expect(warn).not.toHaveBeenCalled();
  });

  it('logs the error name when the error has no code', async () => {
    const client = (await connectRedis('redis://localhost:6380')) as unknown as FakeRedis;
    const timeout = new Error('Command timed out');
    timeout.name = 'TimeoutError';
    client.emit('ready');

    client.emit('error', timeout);

    expect(warn).toHaveBeenCalledWith({
      message: 'Redis connection lost',
      errorCode: 'TimeoutError',
    });
  });

  it('quits a connected client and stops one that is not connected', async () => {
    const ready = new FakeRedis('', {});
    ready.status = 'ready';
    const offline = new FakeRedis('', {});
    offline.status = 'reconnecting';

    await closeRedis(ready as unknown as Redis);
    await closeRedis(offline as unknown as Redis);

    expect(ready.quit).toHaveBeenCalled();
    expect(ready.disconnect).not.toHaveBeenCalled();
    expect(offline.quit).not.toHaveBeenCalled();
    expect(offline.disconnect).toHaveBeenCalled();
  });
});
