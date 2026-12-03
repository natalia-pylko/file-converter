import { ConfigService } from '@/core/config/config.service';

import { ConfirmationSecretService } from './confirmation-secret.service';

const serviceWithKey = (key: string): ConfirmationSecretService =>
  new ConfirmationSecretService({ get: () => key } as unknown as ConfigService);

describe('ConfirmationSecretService', () => {
  const service = serviceWithKey('k'.repeat(32));

  it('is deterministic: the same secret gives the same hash (a magic link is found by it)', () => {
    expect(service.hash('123456')).toBe(service.hash('123456'));
  });

  it('returns 64 hex chars that do not contain the secret', () => {
    const hash = service.hash('123456');

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('123456');
  });

  it('depends on the server key: another key gives another hash', () => {
    expect(serviceWithKey('x'.repeat(32)).hash('123456')).not.toBe(service.hash('123456'));
  });

  it('matches the right secret and rejects a wrong one', () => {
    const stored = service.hash('123456');

    expect(service.matches('123456', stored)).toBe(true);
    expect(service.matches('654321', stored)).toBe(false);
  });

  it('does not throw on a stored hash of a different length', () => {
    expect(service.matches('123456', 'abcd')).toBe(false);
    expect(service.matches('123456', '')).toBe(false);
  });
});
