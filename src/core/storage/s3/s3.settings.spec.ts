import { inspect } from 'node:util';

import { ConfigService } from '@/core/config/config.service';

import { S3Settings } from './s3.settings';

const env: Record<string, unknown> = {
  S3_ENDPOINT: 'http://localhost:9100',
  S3_REGION: 'eu-central-1',
  S3_BUCKET: 'files',
  S3_ACCESS_KEY_ID: 'key-id',
  S3_SECRET_ACCESS_KEY: 'very-secret-value',
  S3_FORCE_PATH_STYLE: true,
  S3_REQUEST_TIMEOUT_MS: 2500,
};
const settings = new S3Settings({ get: (key: string) => env[key] } as unknown as ConfigService);

describe('S3Settings', () => {
  it('reads the values from the config', () => {
    expect(settings).toMatchObject({
      endpoint: 'http://localhost:9100',
      region: 'eu-central-1',
      bucket: 'files',
      forcePathStyle: true,
      requestTimeoutMs: 2500,
    });
    expect(settings.credentials).toEqual({
      accessKeyId: 'key-id',
      secretAccessKey: 'very-secret-value',
    });
  });

  it('without keys leaves the credentials to the SDK', () => {
    const values: Record<string, unknown> = {
      ...env,
      S3_ACCESS_KEY_ID: undefined,
      S3_SECRET_ACCESS_KEY: undefined,
    };
    const config = { get: (key: string) => values[key] } as unknown as ConfigService;

    expect(new S3Settings(config).credentials).toBeUndefined();
  });

  it.each([
    ['production', true],
    ['development', false],
    ['test', false],
  ])('with NODE_ENV=%s fails the start on a misconfiguration: %s', (nodeEnv, expected) => {
    const values: Record<string, unknown> = { ...env, NODE_ENV: nodeEnv };
    const config = { get: (key: string) => values[key] } as unknown as ConfigService;

    expect(new S3Settings(config).failStartOnMisconfiguration).toBe(expected);
  });

  it('keeps the credentials out of serialized and inspected output', () => {
    const dumps = [JSON.stringify(settings), inspect(settings, { showHidden: true, depth: 5 })];

    for (const dump of dumps) {
      expect(dump).toContain('files');
      expect(dump).not.toContain('very-secret-value');
      expect(dump).not.toContain('key-id');
    }
  });
});
