import {
  QueryFailedError,
  QueryRunnerAlreadyReleasedError,
  QueryRunnerProviderAlreadyReleasedError,
} from 'typeorm';

/** https://www.postgresql.org/docs/current/errcodes-appendix.html */
export const PG_UNIQUE_VIOLATION = '23505';
/** ON DELETE RESTRICT; NO ACTION would raise 23503 instead. */
export const PG_RESTRICT_VIOLATION = '23001';
/** query_canceled: `statement_timeout`, or an operator who cancelled the query by hand. */
export const PG_QUERY_CANCELED = '57014';
/** `lock_timeout`: another transaction held the row for too long. */
export const PG_LOCK_NOT_AVAILABLE = '55P03';
/** `idle_in_transaction_session_timeout`: the server closed the connection. */
export const PG_IDLE_TX_TIMEOUT = '25P03';

interface PgDriverError {
  code?: string;
  constraint?: string;
  /** Set by Node on a failed connect (`port`) or DNS lookup (`hostname`). */
  port?: number;
  hostname?: string;
}

/** Where the DB lives: tells its network errors from those of other sockets (SMTP …). */
export interface DatabaseEndpoint {
  host: string;
  port: number;
}

/** The server refuses: SQLSTATE 57P01-03 (shutting down / starting), 53300 (too many connections), our timeouts; class 08 below. */
const SERVER_UNAVAILABLE_CODES = new Set([
  '57P01',
  '57P02',
  '57P03',
  '53300',
  PG_QUERY_CANCELED,
  PG_LOCK_NOT_AVAILABLE,
  PG_IDLE_TX_TIMEOUT,
]);
/** Node socket codes: any connection may raise them, not only the DB one. */
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
]);
/** node-postgres reports a dropped connection, a full pool or a silent server by message only, without a code. */
const UNAVAILABLE_MESSAGES = [
  /connection terminated/i,
  /timeout exceeded when trying to connect/i,
  /query read timeout/i,
];

/** Not a bug in our query but an outage: the client gets 503 and may retry, not 500. */
export function isDatabaseUnavailable(error: unknown, db: DatabaseEndpoint): boolean {
  // The server closed the connection between two queries: TypeORM reports only its released runner.
  if (
    error instanceof QueryRunnerAlreadyReleasedError ||
    error instanceof QueryRunnerProviderAlreadyReleasedError
  ) {
    return true;
  }
  const fromQuery = error instanceof QueryFailedError;
  const cause: unknown = fromQuery ? error.driverError : error;
  if (!(cause instanceof Error)) {
    return false;
  }

  const { code, port, hostname } = cause as PgDriverError;
  if (code !== undefined && (SERVER_UNAVAILABLE_CODES.has(code) || code.startsWith('08'))) {
    return true;
  }
  if (code !== undefined && NETWORK_CODES.has(code)) {
    return fromQuery || port === db.port || hostname === db.host;
  }
  return UNAVAILABLE_MESSAGES.some((pattern) => pattern.test(cause.message));
}

/** The query ran longer than `statement_timeout`: the same 503 for the client, its own category in the log. */
export function isStatementTimeout(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as PgDriverError).code === PG_QUERY_CANCELED
  );
}

/** Uniqueness is guaranteed by the DB (safe under concurrent requests); the code maps it to 409. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }

  const driverError = error.driverError as PgDriverError;

  return (
    driverError.code === PG_UNIQUE_VIOLATION &&
    (constraint === undefined || driverError.constraint === constraint)
  );
}

/** A referenced row cannot be deleted (ON DELETE RESTRICT): the code maps it to 409 «in use». */
export function isRestrictViolation(error: unknown, constraint?: string): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as PgDriverError;
  return (
    driverError.code === PG_RESTRICT_VIOLATION &&
    (constraint === undefined || driverError.constraint === constraint)
  );
}
