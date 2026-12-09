import { Logger } from '@nestjs/common';

import { failClosed } from './fail-closed';
import { RedisUnavailableException } from './redis-unavailable.exception';

describe('failClosed', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the result of a call that succeeds', async () => {
    await expect(failClosed(() => Promise.resolve(5))).resolves.toBe(5);
    expect(warn).not.toHaveBeenCalled();
  });

  it('turns a Redis error into a 503 and keeps it as the cause', async () => {
    const error = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

    const caught = await failClosed(() => Promise.reject(error)).catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(RedisUnavailableException);
    expect((caught as RedisUnavailableException).getStatus()).toBe(503);
    expect((caught as RedisUnavailableException).cause).toBe(error);
    expect((caught as RedisUnavailableException).code).toBe('redis_unavailable');
    // Same body as a DB outage: the client does not need to know which store failed.
    expect((caught as RedisUnavailableException).getResponse()).toEqual({
      statusCode: 503,
      message: 'Service temporarily unavailable',
      error: 'Service Unavailable',
    });
    expect(warn).toHaveBeenCalledWith({ message: 'Redis call failed', errorCode: 'ECONNREFUSED' });
  });

  it('logs the error name when there is no code, never the message', async () => {
    const error = new Error("Stream isn't writeable and enableOfflineQueue options is false");
    error.name = 'ReplyError';

    await expect(failClosed(() => Promise.reject(error))).rejects.toThrow(
      RedisUnavailableException,
    );
    expect(warn).toHaveBeenCalledWith({ message: 'Redis call failed', errorCode: 'ReplyError' });
  });
});
