import { QueryFailedError } from 'typeorm';

import { isUniqueViolation, PG_UNIQUE_VIOLATION } from './postgres-errors';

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
