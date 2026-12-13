import { Logger } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { ConfigService } from '@/core/config/config.service';

import { CsrfRejectedException } from './csrf-rejected.exception';
import { CsrfCheck } from './csrf-check';

const TRUSTED = 'http://localhost:5174';
const OWN = 'http://api.local';

const requestOf = (method: string, headers: Record<string, string>): FastifyRequest =>
  ({ method, headers, protocol: 'http', host: 'api.local' }) as unknown as FastifyRequest;

describe('CsrfCheck', () => {
  const csrf = new CsrfCheck({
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
    expect(() => csrf.assert(requestOf(method, headers))).not.toThrow();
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
    expect(() => csrf.assert(requestOf('POST', headers))).toThrow(CsrfRejectedException);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'csrf_rejected', reason, origin: headers.origin }),
    );
  });

  it('logs the authenticated user when there is one', () => {
    expect(() => csrf.assert(requestOf('POST', { origin: TRUSTED }), 'user-1')).toThrow(
      CsrfRejectedException,
    );
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 'user-1' }));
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
