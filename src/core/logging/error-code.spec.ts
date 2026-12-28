import { QueryFailedError } from 'typeorm';

import { errorCodeOf, errorCodeOrName } from './error-code';

describe('errorCodeOf', () => {
  it('returns the code of an error, or of the driver error inside a QueryFailedError', () => {
    expect(errorCodeOf(Object.assign(new Error('x'), { code: 'ECONNECTION' }))).toBe('ECONNECTION');
    const driverError = Object.assign(new Error('x'), { code: '23505' });
    expect(errorCodeOf(new QueryFailedError('INSERT', [], driverError))).toBe('23505');
  });

  it('reads the code of an object that is not an Error (fs errors under Jest)', () => {
    expect(errorCodeOf({ code: 'ENOENT', message: '/secret/path' })).toBe('ENOENT');
  });

  it('maps a known node-pg client error without a code, plain or inside a QueryFailedError', () => {
    const timeout = new Error('Query read timeout');
    expect(errorCodeOf(new QueryFailedError('UPDATE', [], timeout))).toBe('pg_query_timeout');
    expect(errorCodeOf(new Error('Connection terminated unexpectedly'))).toBe(
      'pg_connection_terminated',
    );
    expect(errorCodeOf(new Error('timeout exceeded when trying to connect'))).toBe(
      'pg_connect_timeout',
    );
  });

  it('never maps a message that only contains a known text', () => {
    expect(errorCodeOf(new Error('Query read timeout for a@b.c'))).toBeUndefined();
    expect(errorCodeOf(new Error('toString'))).toBeUndefined();
  });

  it('turns a numeric code into a string', () => {
    expect(errorCodeOf({ code: 42 })).toBe('42');
  });

  it('is undefined without a code', () => {
    expect(errorCodeOf(new Error('x'))).toBeUndefined();
    expect(errorCodeOf({ code: undefined })).toBeUndefined();
    expect(errorCodeOf({ code: null })).toBeUndefined();
    expect(errorCodeOf('x')).toBeUndefined();
    expect(errorCodeOf(null)).toBeUndefined();
    expect(errorCodeOf(undefined)).toBeUndefined();
  });
});

describe('errorCodeOrName', () => {
  it('prefers the code', () => {
    expect(errorCodeOrName(Object.assign(new TypeError('x'), { code: 'EPIPE' }))).toBe('EPIPE');
  });

  it('falls back to the class name, never the message', () => {
    const error = new RangeError('SELECT * FROM users WHERE email = $1');
    expect(errorCodeOrName(error)).toBe('RangeError');
    expect(errorCodeOrName({ name: 'MaxRetriesPerRequestError', message: 'host:6379' })).toBe(
      'MaxRetriesPerRequestError',
    );
  });

  it('is unknown for a thrown value without code or name', () => {
    expect(errorCodeOrName('boom')).toBe('unknown');
    expect(errorCodeOrName(42)).toBe('unknown');
    expect(errorCodeOrName(undefined)).toBe('unknown');
    expect(errorCodeOrName({})).toBe('unknown');
  });
});
