import { randomUUID } from 'node:crypto';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Short, log-safe id: no spaces or newlines, so a client cannot forge extra log lines. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Reuses a safe client X-Request-Id to correlate logs with the gateway or frontend. */
export function resolveRequestId(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && SAFE_REQUEST_ID.test(value) ? value : randomUUID();
}
