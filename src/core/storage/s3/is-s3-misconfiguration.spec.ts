import { isS3Misconfiguration } from './is-s3-misconfiguration';

const withStatus = (httpStatusCode: number) => ({ $metadata: { httpStatusCode } });

describe('isS3Misconfiguration', () => {
  it.each([301, 400, 403, 404])('status %d is a misconfiguration', (status) => {
    expect(isS3Misconfiguration(withStatus(status))).toBe(true);
  });

  it.each([408, 429, 500, 503])('status %d is temporary', (status) => {
    expect(isS3Misconfiguration(withStatus(status))).toBe(false);
  });

  it.each([
    ['ECONNREFUSED', Object.assign(new Error('refused'), { code: 'ECONNREFUSED', $metadata: {} })],
    ['TimeoutError', Object.assign(new Error('timeout'), { name: 'TimeoutError' })],
    ['undefined', undefined],
  ])('%s has no status and is temporary', (_name, error) => {
    expect(isS3Misconfiguration(error)).toBe(false);
  });
});
