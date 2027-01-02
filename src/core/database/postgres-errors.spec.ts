import {
  QueryFailedError,
  QueryRunnerAlreadyReleasedError,
  QueryRunnerProviderAlreadyReleasedError,
} from 'typeorm';

import {
  isDatabaseUnavailable,
  isRestrictViolation,
  isStatementTimeout,
  isUniqueViolation,
  PG_QUERY_CANCELED,
  PG_RESTRICT_VIOLATION,
  PG_UNIQUE_VIOLATION,
} from './postgres-errors';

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

describe('isRestrictViolation', () => {
  const restrict = queryError({ code: PG_RESTRICT_VIOLATION, constraint: 'fk_user_roles_role_id' });

  it('detects a restrict violation, by constraint when given', () => {
    expect(isRestrictViolation(restrict)).toBe(true);
    expect(isRestrictViolation(restrict, 'fk_user_roles_role_id')).toBe(true);
    expect(isRestrictViolation(restrict, 'fk_other')).toBe(false);
  });

  it('ignores NO ACTION (23503) and non-database errors', () => {
    expect(isRestrictViolation(queryError({ code: '23503' }))).toBe(false);
    expect(isRestrictViolation(new Error('boom'))).toBe(false);
  });
});

describe('isStatementTimeout', () => {
  it('tells a cancelled query from other failures', () => {
    expect(isStatementTimeout(queryError({ code: PG_QUERY_CANCELED }))).toBe(true);
    expect(isStatementTimeout(queryError({ code: '57P01' }))).toBe(false);
    expect(isStatementTimeout(queryError({ code: '55P03' }))).toBe(false);
    expect(isStatementTimeout(new Error('boom'))).toBe(false);
  });
});

describe('isDatabaseUnavailable', () => {
  const db = { host: 'db.internal', port: 5432 };
  const withFields = (fields: object) => Object.assign(new Error('connect failed'), fields);

  it.each(['57P01', '53300', '08006'])(
    'detects the server-side code %s from any source',
    (code) => {
      expect(isDatabaseUnavailable(withFields({ code }), db)).toBe(true);
    },
  );

  it('counts a query cancelled by statement_timeout: 503, not 500', () => {
    expect(isDatabaseUnavailable(queryError({ code: PG_QUERY_CANCELED }), db)).toBe(true);
  });

  it.each([
    ['a lock not obtained in time', queryError({ code: '55P03' })],
    ['a transaction idle for too long', queryError({ code: '25P03' })],
    [
      'a server that does not answer',
      new QueryFailedError('SELECT 1', [], new Error('Query read timeout')),
    ],
    ['a query after the server closed the connection', new QueryRunnerAlreadyReleasedError()],
    [
      'a repository call after the server closed the connection',
      new QueryRunnerProviderAlreadyReleasedError(),
    ],
  ])('detects %s', (_case, error) => {
    expect(isDatabaseUnavailable(error, db)).toBe(true);
  });

  it('looks inside a QueryFailedError', () => {
    expect(isDatabaseUnavailable(queryError({ code: '57P01' }), db)).toBe(true);
  });

  it.each([
    ['a refused connect to the DB port', { code: 'ECONNREFUSED', port: 5432 }],
    ['a DNS failure for the DB host', { code: 'ENOTFOUND', hostname: 'db.internal' }],
  ])('detects %s', (_case, fields) => {
    expect(isDatabaseUnavailable(withFields(fields), db)).toBe(true);
  });

  it('detects a network code inside a QueryFailedError (socket reset mid-query)', () => {
    expect(isDatabaseUnavailable(queryError({ code: 'ECONNRESET' }), db)).toBe(true);
  });

  it.each([
    ['a refused connect to another port (SMTP)', { code: 'ECONNREFUSED', port: 587 }],
    ['a DNS failure for another host', { code: 'ENOTFOUND', hostname: 'smtp.example.com' }],
    ['a network code without an address', { code: 'ETIMEDOUT' }],
  ])('ignores %s', (_case, fields) => {
    expect(isDatabaseUnavailable(withFields(fields), db)).toBe(false);
  });

  it.each(['Connection terminated unexpectedly', 'timeout exceeded when trying to connect'])(
    'detects the node-postgres message "%s"',
    (message) => {
      expect(isDatabaseUnavailable(new Error(message), db)).toBe(true);
    },
  );

  it('ignores query errors and non-errors', () => {
    expect(isDatabaseUnavailable(queryError({ code: PG_UNIQUE_VIOLATION }), db)).toBe(false);
    expect(isDatabaseUnavailable(new Error('boom'), db)).toBe(false);
    expect(isDatabaseUnavailable('ECONNREFUSED', db)).toBe(false);
  });
});
