import { generatePhotoKey } from './generate-photo-key';

describe('generatePhotoKey', () => {
  it('is 128 bits as 32 hex characters, different every time', () => {
    const keys = new Set(Array.from({ length: 50 }, generatePhotoKey));

    expect(keys.size).toBe(50);
    for (const key of keys) {
      expect(key).toMatch(/^[0-9a-f]{32}$/);
    }
  });
});
