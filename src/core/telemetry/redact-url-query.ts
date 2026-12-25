const REDACTED = 'REDACTED';

export function pathOf(url: string): string {
  return url.split('?')[0];
}

/** Keeps the parameter names only: a value may be a searched email (`/users?q=`) or a cursor. */
export function redactedQuery(url: string): string | undefined {
  const index = url.indexOf('?');
  if (index < 0 || index === url.length - 1) return undefined;
  const params = new URLSearchParams(url.slice(index + 1));
  return [...new Set(params.keys())].map((key) => `${key}=${REDACTED}`).join('&');
}
