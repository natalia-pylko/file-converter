import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { GetObjectCommandOutput } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { mockClient } from 'aws-sdk-client-mock';

import type { S3Settings } from '@/core/storage/s3/s3.settings';

import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { S3ResultStorage } from './s3-result-storage';

const BUCKET = 'secret-bucket';

const s3Error = (name: string, status: number): Error =>
  Object.assign(new Error(`failed on ${BUCKET}`), { name, $metadata: { httpStatusCode: status } });

describe('S3ResultStorage', () => {
  const client = new S3Client({ region: 'us-east-1' });
  const s3 = mockClient(client);
  let storage: S3ResultStorage;
  let key: string;
  let logs: unknown[];

  const content = () => Readable.from([Buffer.from('bytes')]);

  beforeEach(() => {
    s3.reset();
    logs = [];
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      logs.push(message);
    });
    storage = new S3ResultStorage(client, { bucket: BUCKET } as S3Settings);
    key = randomUUID();
  });

  afterEach(() => jest.restoreAllMocks());

  it('save writes results/<uuid> once, with the length, and closes the stream', async () => {
    s3.on(PutObjectCommand).resolves({});
    const source = content();

    await storage.save(key, source, 5);

    expect(s3.commandCalls(PutObjectCommand).map((call) => call.args[0].input)).toEqual([
      { Bucket: BUCKET, Key: `results/${key}`, Body: source, ContentLength: 5, IfNoneMatch: '*' },
    ]);
    expect(source.destroyed).toBe(true);
  });

  it('save of an existing key (412) is success', async () => {
    s3.on(PutObjectCommand).rejects(s3Error('PreconditionFailed', 412));

    await expect(storage.save(key, content(), 5)).resolves.toBeUndefined();

    expect(s3.commandCalls(PutObjectCommand)).toHaveLength(1);
    expect(logs).toEqual([]);
  });

  it.each([
    ['ServiceUnavailable', s3Error('ServiceUnavailable', 503)],
    ['TimeoutError', Object.assign(new Error('timeout'), { name: 'TimeoutError' })],
    ['NoSuchBucket', s3Error('NoSuchBucket', 404)],
  ])('save failure %s is unavailable with the code', async (code, failure) => {
    s3.on(PutObjectCommand).rejects(failure);
    const source = content();

    const saving = storage.save(key, source, 5);

    await expect(saving).rejects.toBeInstanceOf(ResultStorageUnavailableError);
    await expect(saving).rejects.toMatchObject({ errorCode: code });
    expect(source.destroyed).toBe(true);
    expect(logs).toEqual([
      expect.objectContaining({ operation: 'save', errorCode: code }) as unknown,
    ]);
  });

  it.each(['../x', 'x', '', 'a/b'])('refuses the key %j without a request', async (bad) => {
    const source = content();

    await expect(storage.save(bad, source, 5)).rejects.toMatchObject({ errorCode: 'invalid_key' });
    await expect(storage.read(bad)).rejects.toMatchObject({ errorCode: 'invalid_key' });
    await expect(storage.delete(bad)).rejects.toMatchObject({ errorCode: 'invalid_key' });

    expect(source.destroyed).toBe(true);
    expect(s3.calls()).toHaveLength(0);
  });

  it('read gives the stream and the size', async () => {
    const body = content();
    s3.on(GetObjectCommand).resolves({
      Body: body as unknown as GetObjectCommandOutput['Body'],
      ContentLength: 5,
    });

    await expect(storage.read(key)).resolves.toEqual({ status: 'found', stream: body, size: 5 });

    expect(s3.commandCalls(GetObjectCommand)[0].args[0].input).toEqual({
      Bucket: BUCKET,
      Key: `results/${key}`,
    });
  });

  it('read of a missing object is not_found', async () => {
    s3.on(GetObjectCommand).rejects(s3Error('NoSuchKey', 404));

    await expect(storage.read(key)).resolves.toEqual({ status: 'not_found' });
  });

  it.each([
    ['AccessDenied', 403],
    ['NoSuchBucket', 404],
  ])('read failure %s is unavailable', async (code, status) => {
    s3.on(GetObjectCommand).rejects(s3Error(code, status));

    await expect(storage.read(key)).rejects.toMatchObject({ errorCode: code });
  });

  it('delete of an existing object is deleted', async () => {
    s3.on(HeadObjectCommand).resolves({});
    s3.on(DeleteObjectCommand).resolves({});

    await expect(storage.delete(key)).resolves.toBe('deleted');

    expect(s3.commandCalls(DeleteObjectCommand)[0].args[0].input).toEqual({
      Bucket: BUCKET,
      Key: `results/${key}`,
    });
  });

  it('delete of a missing object is not_found, DeleteObject still confirms the bucket', async () => {
    s3.on(HeadObjectCommand).rejects(s3Error('NotFound', 404));
    s3.on(DeleteObjectCommand).resolves({});

    await expect(storage.delete(key)).resolves.toBe('not_found');

    expect(s3.commandCalls(DeleteObjectCommand)).toHaveLength(1);
  });

  it('delete with a missing bucket (HEAD 404, then NoSuchBucket) is a failure', async () => {
    s3.on(HeadObjectCommand).rejects(s3Error('NotFound', 404));
    s3.on(DeleteObjectCommand).rejects(s3Error('NoSuchBucket', 404));

    await expect(storage.delete(key)).rejects.toMatchObject({ errorCode: 'NoSuchBucket' });
  });

  it('delete with a refused HEAD is a failure and deletes nothing', async () => {
    s3.on(HeadObjectCommand).rejects(s3Error('AccessDenied', 403));

    await expect(storage.delete(key)).rejects.toMatchObject({ errorCode: 'AccessDenied' });

    expect(s3.commandCalls(DeleteObjectCommand)).toHaveLength(0);
  });

  it('a failed check on start does not stop the app, the log has no bucket', async () => {
    s3.on(HeadBucketCommand).rejects(s3Error('NoSuchBucket', 404));

    await expect(storage.onModuleInit()).resolves.toBeUndefined();

    expect(s3.commandCalls(HeadBucketCommand)[0].args[0].input).toEqual({ Bucket: BUCKET });
    expect(logs).toEqual([
      {
        message: 'Result storage operation failed',
        event: 'transformation_storage_failed',
        operation: 'init',
        errorCode: 'NoSuchBucket',
      },
    ]);
    expect(JSON.stringify(logs)).not.toContain(BUCKET);
  });

  it('a misconfigured bucket stops the start when required, after the log', async () => {
    s3.on(HeadBucketCommand).rejects(s3Error('NoSuchBucket', 404));
    const strict = new S3ResultStorage(client, {
      bucket: BUCKET,
      failStartOnMisconfiguration: true,
    } as S3Settings);

    await expect(strict.onModuleInit()).rejects.toThrow('NoSuchBucket');

    expect(logs).toEqual([
      expect.objectContaining({ operation: 'init', errorCode: 'NoSuchBucket' }) as unknown,
    ]);
  });

  it('logs of a failed operation have neither the key nor the bucket', async () => {
    s3.on(GetObjectCommand).rejects(s3Error('AccessDenied', 403));

    await expect(storage.read(key)).rejects.toBeInstanceOf(ResultStorageUnavailableError);

    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain(key);
    expect(JSON.stringify(logs)).not.toContain(BUCKET);
  });
});
