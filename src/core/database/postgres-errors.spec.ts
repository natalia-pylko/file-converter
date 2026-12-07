import { QueryFailedError } from 'typeorm';

import { isDatabaseUnavailable, isUniqueViolation, PG_UNIQUE_VIOLATION } from './postgres-errors';

function queryError(driverError: object): QueryFailedError {
  return new QueryFailedError('INSERT ...', [], Object.assign(new Error('db error'), driverError));
}

describe('isUniqueViolation', () => {
  const unique = queryError({ code: PG_UNIQUE_VIOLATION, constraint: 'uq_users_email' });

  it('detects a unique violation', () => {
    expect(isUniqueViolation(unique)).toBe(true);
  });

  it('matches the constraint name when given', () => {
    expect(isUniqueViolation(unique, 'uq_users_email')).toBe(true);
    expect(isUniqueViolation(unique, 'uq_other')).toBe(false);
  });

  it('ignores other database errors and non-database errors', () => {
    expect(isUniqueViolation(queryError({ code: '23503' }))).toBe(false);
    expect(isUniqueViolation(new Error('boom'))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
  });
});

describe('isDatabaseUnavailable', () => {
  const withCode = (code: string) => Object.assign(new Error('connect failed'), { code });

  it.each(['ECONNREFUSED', 'ETIMEDOUT', '57P01', '53300', '08006'])(
    'detects a connection error with code %s',
    (code) => {
      expect(isDatabaseUnavailable(withCode(code))).toBe(true);
    },
  );

  it('looks inside a QueryFailedError', () => {
    expect(isDatabaseUnavailable(queryError({ code: '57P01' }))).toBe(true);
  });

  it.each(['Connection terminated unexpectedly', 'timeout exceeded when trying to connect'])(
    'detects node-postgres errors without a code: %s',
    (message) => {
      expect(isDatabaseUnavailable(new Error(message))).toBe(true);
    },
  );

  it('ignores query errors and non-errors', () => {
    expect(isDatabaseUnavailable(queryError({ code: PG_UNIQUE_VIOLATION }))).toBe(false);
    expect(isDatabaseUnavailable(new Error('boom'))).toBe(false);
    expect(isDatabaseUnavailable('ECONNREFUSED')).toBe(false);
  });
});
