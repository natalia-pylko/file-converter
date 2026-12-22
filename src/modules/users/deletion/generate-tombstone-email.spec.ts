import { generateTombstoneEmail } from './generate-tombstone-email';

describe('generateTombstoneEmail', () => {
  it('gives deleted.<32 hex>@example.invalid, different every time', () => {
    const first = generateTombstoneEmail();

    expect(first).toMatch(/^deleted\.[0-9a-f]{32}@example\.invalid$/);
    expect(generateTombstoneEmail()).not.toBe(first);
  });
});
