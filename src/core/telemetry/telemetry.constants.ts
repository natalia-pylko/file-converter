/** Stable across instances and versions: dashboards filter by it. */
export const SERVICE_NAME = 'file-converter';

/** Health probes run every few seconds and would bury real requests. */
export const UNTRACED_PATHS: readonly string[] = ['/health/live', '/health/ready'];

/** Our X-Request-Id on the request span; the trace id stays W3C. */
export const REQUEST_ID_ATTRIBUTE = 'app.request_id';

/** Personal data the HTTP instrumentation records by default (IP, User-Agent header): not needed, not collected. */
export const CLIENT_ATTRIBUTES: readonly string[] = [
  'client.address',
  'client.port',
  'network.peer.address',
  'network.peer.port',
  'user_agent.original',
];
