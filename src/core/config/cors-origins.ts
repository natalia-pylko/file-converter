/** `http(s)://host[:port]` — an origin has no path, query or trailing slash. */
export const ORIGIN_PATTERN = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;

/**
 * Parses `CORS_ORIGINS` ("a, b,,c") into a clean list of origins.
 * Lower-cased: browsers send the Origin header in lower case and CORS compares exactly.
 */
export function parseCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim().toLowerCase())
    .filter(Boolean);
}

/** At least one origin, and every origin is `http(s)://host[:port]`. */
export function isValidCorsOrigins(value: string): boolean {
  const origins = parseCorsOrigins(value);
  return origins.length > 0 && origins.every((origin) => ORIGIN_PATTERN.test(origin));
}
