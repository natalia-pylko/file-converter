import { QueryFailedError } from 'typeorm';

import type { ConfigService } from '@/core/config/config.service';

import { DatabaseOutageCheck } from './database-outage.check';

const settings: Record<string, unknown> = { POSTGRES_HOST: 'db.internal', POSTGRES_PORT: 5434 };
const check = new DatabaseOutageCheck({
  get: (key: string) => settings[key],
} as unknown as ConfigService);

const socketError = (fields: object): Error => Object.assign(new Error('connect failed'), fields);

describe('DatabaseOutageCheck', () => {
  it('is an outage when the connection to the DB port is refused', () => {
    expect(check.isUnavailable(socketError({ code: 'ECONNREFUSED', port: 5434 }))).toBe(true);
  });

  it('is not an outage when another socket (SMTP) is refused', () => {
    expect(check.isUnavailable(socketError({ code: 'ECONNREFUSED', port: 1025 }))).toBe(false);
  });

  it('is an outage when the DB host name does not resolve', () => {
    expect(check.isUnavailable(socketError({ code: 'ENOTFOUND', hostname: 'db.internal' }))).toBe(
      true,
    );
  });

  it('is an outage when the server is shutting down (57P01)', () => {
    const error = new QueryFailedError('SELECT 1', [], socketError({ code: '57P01' }));
    expect(check.isUnavailable(error)).toBe(true);
  });

  it('is not an outage for a bug in the query', () => {
    const error = new QueryFailedError('SELECT 1', [], socketError({ code: '42703' }));
    expect(check.isUnavailable(error)).toBe(false);
  });
});
