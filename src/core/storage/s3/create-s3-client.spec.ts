import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { GetObjectCommand, HeadBucketCommand } from '@aws-sdk/client-s3';

import { createS3Client } from './create-s3-client';
import type { S3Settings } from './s3.settings';

const settingsFor = (overrides: Partial<S3Settings> = {}): S3Settings =>
  ({
    endpoint: 'http://localhost:9100',
    region: 'eu-central-1',
    bucket: 'files',
    credentials: { accessKeyId: 'key-id', secretAccessKey: 'secret' },
    forcePathStyle: true,
    requestTimeoutMs: 10000,
    ...overrides,
  }) as S3Settings;

describe('createS3Client', () => {
  it('configures endpoint, addressing, retries and checksums', async () => {
    const { config } = createS3Client(settingsFor());

    expect(await config.endpoint?.()).toMatchObject({ hostname: 'localhost', port: 9100 });
    expect(await config.region()).toBe('eu-central-1');
    expect(config.forcePathStyle).toBe(true);
    expect(await config.maxAttempts()).toBe(2);
    expect(await config.requestChecksumCalculation()).toBe('WHEN_REQUIRED');
    expect(await config.responseChecksumValidation()).toBe('WHEN_REQUIRED');
    expect(await config.credentials()).toMatchObject({ accessKeyId: 'key-id' });
  });

  describe('against a server that never answers', () => {
    let server: Server;
    let requests = 0;

    beforeAll(async () => {
      server = createServer(() => {
        requests += 1;
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    });

    afterAll(() => {
      server.closeAllConnections();
      server.close();
    });

    it('gives up after the request timeout, having tried twice', async () => {
      const { port } = server.address() as AddressInfo;
      const client = createS3Client(
        settingsFor({ endpoint: `http://127.0.0.1:${port}`, requestTimeoutMs: 200 }),
      );
      const abort = new AbortController();
      // Safety net: without the request timeout the call would hang.
      const guard = setTimeout(() => abort.abort(), 3000);

      await expect(
        client.send(new HeadBucketCommand({ Bucket: 'files' }), { abortSignal: abort.signal }),
      ).rejects.toMatchObject({ name: 'TimeoutError' });
      expect(requests).toBe(2);

      clearTimeout(guard);
      client.destroy();
    });
  });

  describe('against a server that stalls in the middle of the body', () => {
    let server: Server;

    beforeAll(async () => {
      server = createServer((_req, res) => {
        res.writeHead(200, { 'content-length': '100', 'content-type': 'text/plain' });
        res.write('first part');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    });

    afterAll(() => {
      server.closeAllConnections();
      server.close();
    });

    it('fails the body stream after the timeout of silence', async () => {
      const { port } = server.address() as AddressInfo;
      const client = createS3Client(
        settingsFor({ endpoint: `http://127.0.0.1:${port}`, requestTimeoutMs: 200 }),
      );
      const { Body } = await client.send(new GetObjectCommand({ Bucket: 'files', Key: 'k' }));
      let guard: NodeJS.Timeout | undefined;
      // Safety net: without the socket timeout the body would never end.
      const stalled = new Promise<never>((_resolve, reject) => {
        guard = setTimeout(() => reject(new Error('body still open')), 3000);
      });

      await expect(Promise.race([Body!.transformToString(), stalled])).rejects.toMatchObject({
        name: 'TimeoutError',
      });

      clearTimeout(guard);
      client.destroy();
    });
  });
});
