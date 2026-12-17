import { JwtService } from '@nestjs/jwt';

import { ConfigService } from '@/core/config/config.service';
import { Config } from '@/core/config/config.types';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { TokenSigningFailedException } from '@/modules/auth/auth.exceptions';

import { TokenService } from './token.service';

const USER_ID = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';

const configValues: Partial<Config> = {
  JWT_ACCESS_SECRET: 'access-secret-of-at-least-32-bytes!!',
  JWT_REFRESH_SECRET: 'refresh-secret-of-at-least-32-bytes!',
  JWT_ISSUER: 'file-converter-api',
  JWT_AUDIENCE: 'file-converter-web',
};
const config = { get: (key: keyof Config) => configValues[key] } as ConfigService;

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('TokenService', () => {
  const jwt = new JwtService();
  const audit = { tokenSigningFailed: jest.fn() };
  const service = new TokenService(jwt, audit as unknown as AuthAudit, config);

  /** Any token our keys can sign, to break exactly one claim. */
  const signRaw = (payload: object, options: Parameters<JwtService['sign']>[1] = {}) =>
    jwt.sign(payload, {
      secret: configValues.JWT_ACCESS_SECRET,
      algorithm: 'HS256',
      issuer: configValues.JWT_ISSUER,
      audience: configValues.JWT_AUDIENCE,
      expiresIn: 900,
      ...options,
    });

  afterEach(() => jest.restoreAllMocks());

  describe('issuePair', () => {
    it('signs access for 15 minutes and refresh for 30 days with only identity claims', async () => {
      const { accessToken, refreshToken } = await service.issuePair(USER_ID);

      const access = jwt.decode<Record<string, unknown>>(accessToken);
      const refresh = jwt.decode<Record<string, unknown>>(refreshToken);
      expect(Object.keys(access).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'sub', 'token_use']);
      expect(access).toMatchObject({
        sub: USER_ID,
        token_use: 'access',
        iss: 'file-converter-api',
        aud: 'file-converter-web',
      });
      expect(Number(access.exp) - Number(access.iat)).toBe(15 * 60);
      expect(refresh).toMatchObject({ sub: USER_ID, token_use: 'refresh' });
      expect(Number(refresh.exp) - Number(refresh.iat)).toBe(30 * 24 * 60 * 60);
      expect(jwt.decode(accessToken, { complete: true })).toMatchObject({
        header: { alg: 'HS256' },
      });
    });

    it('verifies each token only as its own type', async () => {
      const { accessToken, refreshToken } = await service.issuePair(USER_ID);

      await expect(service.verify(accessToken, 'access')).resolves.toEqual({
        ok: true,
        userId: USER_ID,
      });
      await expect(service.verify(refreshToken, 'refresh')).resolves.toEqual({
        ok: true,
        userId: USER_ID,
      });
      // Different keys: a refresh token is not even a valid signature for access.
      await expect(service.verify(refreshToken, 'access')).resolves.toEqual({
        ok: false,
        reason: 'signature',
      });
    });

    it('throws 503 and logs when signing fails, so no cookie is set', async () => {
      jest.spyOn(jwt, 'signAsync').mockRejectedValueOnce(new Error('sign failed'));

      await expect(service.issuePair(USER_ID)).rejects.toBeInstanceOf(TokenSigningFailedException);
      expect(audit.tokenSigningFailed).toHaveBeenCalledWith(USER_ID, undefined);
    });
  });

  describe('verify rejects', () => {
    it.each([
      ['missing', undefined, 'missing'],
      ['empty', '', 'missing'],
      ['malformed', 'not-a-jwt', 'malformed'],
    ] as const)('a %s token', async (_name, token, reason) => {
      await expect(service.verify(token, 'access')).resolves.toEqual({ ok: false, reason });
    });

    it('a token with a changed payload (signature no longer matches)', async () => {
      const [header, , signature] = signRaw({ sub: USER_ID, token_use: 'access' }).split('.');
      const forged = [
        header,
        base64url({ sub: USER_ID, token_use: 'access', admin: true }),
        signature,
      ];

      await expect(service.verify(forged.join('.'), 'access')).resolves.toEqual({
        ok: false,
        reason: 'signature',
      });
    });

    it('alg "none": an unsigned token is never accepted', async () => {
      const now = Math.floor(Date.now() / 1000);
      const unsigned = `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url({
        sub: USER_ID,
        token_use: 'access',
        iss: configValues.JWT_ISSUER,
        aud: configValues.JWT_AUDIENCE,
        iat: now,
        exp: now + 900,
      })}.`;

      await expect(service.verify(unsigned, 'access')).resolves.toEqual({
        ok: false,
        reason: 'signature',
      });
    });

    it('a refresh-typed token signed with the access key (token_use is checked too)', async () => {
      const token = signRaw({ sub: USER_ID, token_use: 'refresh' });

      await expect(service.verify(token, 'access')).resolves.toEqual({
        ok: false,
        reason: 'token_use',
      });
    });

    it.each([
      ['another issuer', { issuer: 'someone-else' }],
      ['another audience', { audience: 'someone-else' }],
    ])('%s', async (_name, options) => {
      const token = signRaw({ sub: USER_ID, token_use: 'access' }, options);

      await expect(service.verify(token, 'access')).resolves.toEqual({
        ok: false,
        reason: 'claims',
      });
    });

    it('a token without exp (the library would accept it forever)', async () => {
      const token = jwt.sign(
        { sub: USER_ID, token_use: 'access' },
        {
          secret: configValues.JWT_ACCESS_SECRET,
          issuer: configValues.JWT_ISSUER,
          audience: configValues.JWT_AUDIENCE,
        },
      );

      await expect(service.verify(token, 'access')).resolves.toEqual({
        ok: false,
        reason: 'claims',
      });
    });

    it('a sub that is not a user id', async () => {
      const token = signRaw({ sub: 'admin', token_use: 'access' });

      await expect(service.verify(token, 'access')).resolves.toEqual({
        ok: false,
        reason: 'claims',
      });
    });

    it('iat more than 30 s in the future', async () => {
      const iat = Math.floor(Date.now() / 1000) + 31;
      const token = signRaw({ sub: USER_ID, token_use: 'access', iat });

      await expect(service.verify(token, 'access')).resolves.toEqual({
        ok: false,
        reason: 'claims',
      });
    });
  });

  describe('expiry with 30 s clock tolerance', () => {
    it('accepts 20 s after exp and rejects 31 s after exp', async () => {
      // jsonwebtoken reads the clock via Date.now; fake timers would freeze its async callbacks.
      const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T10:00:00Z'));
      const { accessToken } = await service.issuePair(USER_ID);

      clock.mockReturnValue(Date.parse('2026-12-04T10:15:20Z'));
      await expect(service.verify(accessToken, 'access')).resolves.toMatchObject({ ok: true });

      clock.mockReturnValue(Date.parse('2026-12-04T10:15:31Z'));
      await expect(service.verify(accessToken, 'access')).resolves.toEqual({
        ok: false,
        reason: 'expired',
      });
    });
  });

  it('rethrows errors that are not about the token', async () => {
    jest.spyOn(jwt, 'verifyAsync').mockRejectedValueOnce(new Error('bug'));

    await expect(service.verify('x.y.z', 'access')).rejects.toThrow('bug');
  });
});
