// Swagger UI interceptors (dev /docs only). Nest sends them to the browser via toString(),
// so each function must be self-contained: no imports, no outer constants.

interface SwaggerRequest {
  url: string;
}

interface SwaggerResponse {
  url: string;
  status: number;
}

/** Before an API call: refresh the cookies if the access token (15 min) is about to expire. */
export async function swaggerRefreshBeforeRequest<T extends SwaggerRequest>(
  request: T,
): Promise<T> {
  const issuedAt = Number(sessionStorage.getItem('docs.tokensIssuedAt'));
  const path = new URL(request.url, location.origin).pathname;
  if (!issuedAt || path.startsWith('/auth/') || Date.now() - issuedAt < 14 * 60 * 1000) {
    return request;
  }
  const refreshed = await fetch('/auth/refresh', { method: 'POST', credentials: 'same-origin' });
  if (refreshed.ok) {
    sessionStorage.setItem('docs.tokensIssuedAt', String(Date.now()));
  } else {
    sessionStorage.removeItem('docs.tokensIssuedAt');
  }
  return request;
}

/** After a call: remember when login / confirm / refresh set fresh cookies, forget on logout. */
export function swaggerTrackTokens<T extends SwaggerResponse>(response: T): T {
  const path = new URL(response.url, location.origin).pathname;
  const issuesTokens = ['/auth/login', '/auth/login/confirm', '/auth/refresh'].includes(path);
  if (issuesTokens && response.status === 204) {
    sessionStorage.setItem('docs.tokensIssuedAt', String(Date.now()));
  } else if (path === '/auth/logout' || (path === '/auth/refresh' && response.status === 401)) {
    sessionStorage.removeItem('docs.tokensIssuedAt');
  }
  return response;
}
