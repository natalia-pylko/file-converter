const REDACTED = 'REDACTED';

// A name we wrote ourselves (`searchBy`, `cursor`); anything else may be a value sent without `=`.
const SAFE_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

export function pathOf(url: string): string {
  return url.split('?')[0];
}

/** Keeps the parameter names only: a value may be a searched email (`/users?q=`) or a cursor. */
export function redactedQuery(url: string): string | undefined {
  const index = url.indexOf('?');
  if (index < 0 || index === url.length - 1) return undefined;
  const params = new URLSearchParams(url.slice(index + 1));
  const names = [...params.keys()].map((key) =>
    SAFE_NAME.test(key) ? `${key}=${REDACTED}` : REDACTED,
  );
  return [...new Set(names)].join('&');
}

/** The same URL (path or absolute) with the query values hidden. */
export function redactedUrl(url: string): string {
  const query = redactedQuery(url);
  return query ? `${pathOf(url)}?${query}` : pathOf(url);
}
