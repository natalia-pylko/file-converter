import { ConfigService } from '@/core/config/config.service';

import { PasswordService } from './password.service';

/** Real argon2 at the lowest cost: a test is about behaviour, not about hashing time. */
const withCost = (memoryKib = 1024, timeCost = 1): PasswordService =>
  new PasswordService({
    get: (key: string) =>
      ({ PASSWORD_HASH_MEMORY_KIB: memoryKib, PASSWORD_HASH_TIME_COST: timeCost })[key],
  } as unknown as ConfigService);

describe('PasswordService', () => {
  const service = withCost();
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

  it('hashes with the memory and passes from the config', async () => {
    await expect(withCost(2048, 2).hash(password)).resolves.toMatch(
      /^\$argon2id\$v=19\$m=2048,t=2,/,
    );
  });
});

describe('PasswordService.verifyOrDummy', () => {
  const service = withCost(2048, 2);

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
    // The cost of a real hash, so an unknown email takes as long as a known one.
    expect(verify).toHaveBeenCalledWith(
      expect.stringMatching(/^\$argon2id\$v=19\$m=2048,t=2,/),
      'Secret123',
    );
  });

  it('a null hash (anonymized user) is checked like a missing one', async () => {
    const verify = jest.spyOn(service, 'verify');

    await expect(service.verifyOrDummy(null, 'Secret123')).resolves.toBe(false);
    expect(verify).toHaveBeenCalledWith(expect.stringMatching(/^\$argon2id\$/), 'Secret123');
  });

  it('refuses to skip the dummy check if the hash was not prepared', async () => {
    await expect(withCost().verifyOrDummy(undefined, 'x')).rejects.toThrow('not initialized');
  });
});
