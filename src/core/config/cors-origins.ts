/** `http(s)://host[:port]` — an origin has no path, query or trailing slash. */
export const ORIGIN_PATTERN = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;

/** Parses `CORS_ORIGINS` ("a, b,,c") into a clean list of origins. */
export function parseCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
