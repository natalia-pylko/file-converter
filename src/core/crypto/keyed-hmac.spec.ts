import { KeyedHmac } from './keyed-hmac';

describe('KeyedHmac', () => {
  const hmac = new KeyedHmac('k'.repeat(32));

  it('is deterministic: the same value gives the same hash', () => {
    expect(hmac.hash('123456')).toBe(hmac.hash('123456'));
  });

  it('returns 64 hex chars that do not contain the value', () => {
    const hash = hmac.hash('123456');

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('123456');
  });

  it('depends on the key: another key gives another hash', () => {
    expect(new KeyedHmac('x'.repeat(32)).hash('123456')).not.toBe(hmac.hash('123456'));
  });

  it('matches the right value and rejects a wrong one', () => {
    const stored = hmac.hash('123456');

    expect(hmac.matches('123456', stored)).toBe(true);
    expect(hmac.matches('654321', stored)).toBe(false);
  });

  it('does not throw on a stored hash of a different length', () => {
    expect(hmac.matches('123456', 'abcd')).toBe(false);
    expect(hmac.matches('123456', '')).toBe(false);
  });
});
