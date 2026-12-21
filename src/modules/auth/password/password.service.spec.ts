import { PasswordService } from './password.service';

// Real argon2 (~64 MB, ~100 ms per hash): under a parallel full run 5 s was not always enough.
jest.setTimeout(20_000);

describe('PasswordService', () => {
  const service = new PasswordService();
  const password = 'Secret123';

  it('produces an Argon2id hash that does not contain the password', async () => {
    const hash = await service.hash(password);

    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain(password);
  });

  it('uses a new salt every time, so equal passwords give different hashes', async () => {
    const [first, second] = await Promise.all([service.hash(password), service.hash(password)]);

    expect(first).not.toBe(second);
  });

  it('verifies the correct password and rejects a wrong one', async () => {
    const hash = await service.hash(password);

    await expect(service.verify(hash, password)).resolves.toBe(true);
    await expect(service.verify(hash, 'Secret124')).resolves.toBe(false);
  });
});

describe('PasswordService.verifyOrDummy', () => {
  const service = new PasswordService();

  beforeAll(() => service.onModuleInit());

  afterEach(() => jest.restoreAllMocks());

  it('checks a real hash like verify', async () => {
    const hash = await service.hash('Secret123');

    await expect(service.verifyOrDummy(hash, 'Secret123')).resolves.toBe(true);
    await expect(service.verifyOrDummy(hash, 'Secret124')).resolves.toBe(false);
  });

  it('without a hash still runs argon2 on the dummy hash and returns false', async () => {
    const verify = jest.spyOn(service, 'verify');

    await expect(service.verifyOrDummy(undefined, 'Secret123')).resolves.toBe(false);
    expect(verify).toHaveBeenCalledWith(expect.stringMatching(/^\$argon2id\$/), 'Secret123');
  });

  it('a null hash (anonymized user) is checked like a missing one', async () => {
    const verify = jest.spyOn(service, 'verify');

    await expect(service.verifyOrDummy(null, 'Secret123')).resolves.toBe(false);
    expect(verify).toHaveBeenCalledWith(expect.stringMatching(/^\$argon2id\$/), 'Secret123');
  });

  it('refuses to skip the dummy check if the hash was not prepared', async () => {
    await expect(new PasswordService().verifyOrDummy(undefined, 'x')).rejects.toThrow(
      'not initialized',
    );
  });
});
