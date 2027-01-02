import { ThrottlerName } from './use-throttler.decorator';

/** Of a 429: plain for the global and per-user limits, `retry-after-<name>` for a named one. */
export const RETRY_AFTER_HEADERS = [
  'retry-after',
  ...Object.values(ThrottlerName).map((name) => `retry-after-${name.toLowerCase()}`),
];
