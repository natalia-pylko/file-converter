import { swaggerRefreshBeforeRequest, swaggerTrackTokens } from './swagger-auto-refresh';

const KEY = 'docs.tokensIssuedAt';
const ORIGIN = 'http://localhost:3007';
const FIFTEEN_MIN = 15 * 60 * 1000;

describe('swagger auto refresh', () => {
  let storage: Map<string, string>;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    storage = new Map();
    fetchMock = jest.fn().mockResolvedValue({ ok: true });
    Object.assign(globalThis, {
      location: { origin: ORIGIN },
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      fetch: fetchMock,
    });
  });

  afterEach(() => {
    const globals = globalThis as Record<string, unknown>;
    delete globals.location;
    delete globals.sessionStorage;
    jest.restoreAllMocks();
  });

  describe('swaggerTrackTokens', () => {
    it.each(['/auth/login', '/auth/login/confirm', '/auth/refresh'])(
      'remembers the time after 204 from %s',
      (path) => {
        jest.spyOn(Date, 'now').mockReturnValue(1000);

        swaggerTrackTokens({ url: `${ORIGIN}${path}`, status: 204 });

        expect(storage.get(KEY)).toBe('1000');
      },
    );

    it('ignores a login that needs email confirmation (202)', () => {
      swaggerTrackTokens({ url: `${ORIGIN}/auth/login`, status: 202 });

      expect(storage.has(KEY)).toBe(false);
    });

    it.each([
      ['/auth/logout', 204],
      ['/auth/refresh', 401],
    ])('forgets the time after %s (%i)', (path, status) => {
      storage.set(KEY, '1000');

      swaggerTrackTokens({ url: `${ORIGIN}${path}`, status });

      expect(storage.has(KEY)).toBe(false);
    });
  });

  describe('swaggerRefreshBeforeRequest', () => {
    const request = { url: `${ORIGIN}/admin/rbac/roles` };

    it('does nothing before login', async () => {
      await expect(swaggerRefreshBeforeRequest(request)).resolves.toBe(request);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does nothing while the access token is fresh', async () => {
      storage.set(KEY, '1000');
      jest.spyOn(Date, 'now').mockReturnValue(1000 + 60_000);

      await swaggerRefreshBeforeRequest(request);

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refreshes first when the token is about to expire', async () => {
      storage.set(KEY, '1000');
      jest.spyOn(Date, 'now').mockReturnValue(1000 + FIFTEEN_MIN - 30_000);

      await expect(swaggerRefreshBeforeRequest(request)).resolves.toBe(request);

      expect(fetchMock).toHaveBeenCalledWith('/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
      });
      expect(storage.get(KEY)).toBe(String(1000 + FIFTEEN_MIN - 30_000));
    });

    it('forgets the time when refresh fails', async () => {
      storage.set(KEY, '1000');
      jest.spyOn(Date, 'now').mockReturnValue(1000 + FIFTEEN_MIN);
      fetchMock.mockResolvedValue({ ok: false });

      await swaggerRefreshBeforeRequest(request);

      expect(storage.has(KEY)).toBe(false);
    });

    it('never refreshes before an /auth/* call (no loop)', async () => {
      storage.set(KEY, '1000');
      jest.spyOn(Date, 'now').mockReturnValue(1000 + FIFTEEN_MIN);

      await swaggerRefreshBeforeRequest({ url: `${ORIGIN}/auth/refresh` });

      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
