type InjectResponse = { headers: Record<string, unknown> };

/** All `Set-Cookie` headers of a response (none → empty array). */
export const setCookies = (res: InjectResponse): string[] => {
  const header = res.headers['set-cookie'];
  return header === undefined ? [] : ([] as string[]).concat(header as string | string[]);
};

/** The whole `Set-Cookie` line of one cookie, attributes included; '' if not set. */
export const cookieNamed = (res: InjectResponse, name: string): string =>
  setCookies(res).find((c) => c.startsWith(`${name}=`)) ?? '';

/** Just the value of a cookie set by the response. */
export const tokenOf = (res: InjectResponse, name: string): string =>
  cookieNamed(res, name).split(';')[0].split('=')[1];
