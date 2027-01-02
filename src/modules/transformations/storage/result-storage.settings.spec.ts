import type { ConfigService } from '@/core/config/config.service';

import { ResultStorageSettings } from './result-storage.settings';

describe('ResultStorageSettings', () => {
  it.each([
    ['production', false],
    ['development', true],
    ['test', true],
  ])('NODE_ENV=%s: the storage marker is created on start: %s', (env, expected) => {
    const values: Record<string, unknown> = { NODE_ENV: env, TRANSFORM_STORAGE_DIR: './results' };
    const config = { get: (name: string) => values[name] } as unknown as ConfigService;

    expect(new ResultStorageSettings(config).createMarker).toBe(expected);
  });
});
