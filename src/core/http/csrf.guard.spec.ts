import { ExecutionContext, Logger } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

import { CsrfRejectedException } from './csrf-rejected.exception';
import { CsrfGuard } from './csrf.guard';

const TRUSTED = 'http://localhost:5174';
const OWN = 'http://api.local';

const contextOf = (method: string, headers: Record<string, string>): ExecutionContext =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ method, headers, protocol: 'http', host: 'api.local' }),
    }),
  }) as unknown as ExecutionContext;

describe('CsrfGuard', () => {
  const guard = new CsrfGuard({
    get: () => `${TRUSTED},http://localhost:4200`,
  } as unknown as ConfigService);
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['GET from any origin', 'GET', { origin: 'https://evil.example.com' }],
    ['OPTIONS preflight', 'OPTIONS', { origin: 'https://evil.example.com' }],
    ['POST without Origin (curl, server clients)', 'POST', {}],
    ['POST without Origin from the same site', 'POST', { 'sec-fetch-site': 'same-site' }],
    ['same-origin POST', 'POST', { origin: OWN }],
    [
      'trusted origin with X-CSRF-Protection: 1',
      'POST',
      { origin: TRUSTED, 'x-csrf-protection': '1' },
    ],
    [
      'trusted origin in upper case',
      'DELETE',
      { origin: TRUSTED.toUpperCase(), 'x-csrf-protection': '1' },
    ],
  ])('allows %s', (_case, method, headers) => {
    expect(guard.canActivate(contextOf(method, headers))).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>, string]>([
    [
      'untrusted origin, even with the header',
      { origin: 'https://evil.example.com', 'x-csrf-protection': '1' },
      'untrusted_origin',
    ],
    [
      'sandboxed page (Origin: null)',
      { origin: 'null', 'x-csrf-protection': '1' },
      'untrusted_origin',
    ],
    ['trusted origin without the header', { origin: TRUSTED }, 'missing_header'],
    [
      'trusted origin with a value other than 1',
      { origin: TRUSTED, 'x-csrf-protection': 'true' },
      'missing_header',
    ],
    [
      'no Origin, but the browser says cross-site',
      { 'sec-fetch-site': 'cross-site' },
      'cross_site_without_origin',
    ],
  ])('rejects %s with 403 and logs the reason', (_case, headers, reason) => {
    expect(() => guard.canActivate(contextOf('POST', headers))).toThrow(CsrfRejectedException);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'csrf_rejected', reason, origin: headers.origin }),
    );
  });

  it('the 403 body has the csrf_rejected code', () => {
    expect(new CsrfRejectedException().getResponse()).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Cross-origin request rejected',
      code: 'csrf_rejected',
    });
  });
});
