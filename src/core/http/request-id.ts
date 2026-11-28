import { randomUUID } from 'node:crypto';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Short, log-safe id: no spaces or newlines, so a client cannot forge extra log lines. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Reuses the client's X-Request-Id (e.g. from a gateway or the frontend) to correlate logs,
 * but only if it is safe; otherwise generates a new UUID.
 */
export function resolveRequestId(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && SAFE_REQUEST_ID.test(value) ? value : randomUUID();
}
