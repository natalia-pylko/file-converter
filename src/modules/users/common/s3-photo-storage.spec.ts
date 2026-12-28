import { Readable } from 'node:stream';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { GetObjectCommandOutput } from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { mockClient } from 'aws-sdk-client-mock';

import type { S3Settings } from '@/core/storage/s3/s3.settings';

import { ORPHAN_PAGE_SIZE } from './photo-storage.constants';
import { PhotoStorageUnavailableError } from './photo-storage.types';
import { S3PhotoStorage } from './s3-photo-storage';

const BUCKET = 'secret-bucket';
const KEY = 'a'.repeat(32);

const s3Error = (name: string, status: number): Error =>
  Object.assign(new Error(`failed on ${BUCKET}`), { name, $metadata: { httpStatusCode: status } });

const collect = async (pages: AsyncIterable<string[]>): Promise<string[][]> => {
  const all: string[][] = [];
  for await (const page of pages) all.push(page);
  return all;
};

describe('S3PhotoStorage', () => {
  const client = new S3Client({ region: 'us-east-1' });
  const s3 = mockClient(client);
  let storage: S3PhotoStorage;
  let logs: unknown[];

  beforeEach(() => {
    s3.reset();
    logs = [];
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      logs.push(message);
    });
    storage = new S3PhotoStorage(client, { bucket: BUCKET } as S3Settings);
  });

  afterEach(() => jest.restoreAllMocks());

  const expectNoSecretsInLogs = () => {
    expect(JSON.stringify(logs)).not.toContain(KEY);
    expect(JSON.stringify(logs)).not.toContain(BUCKET);
  };

  it('checks the bucket on start, a failure is logged and does not stop the app', async () => {
    s3.on(HeadBucketCommand).rejects(s3Error('NoSuchBucket', 404));

    await expect(storage.onModuleInit()).resolves.toBeUndefined();

    expect(s3.commandCalls(HeadBucketCommand).map((call) => call.args[0].input)).toEqual([
      { Bucket: BUCKET },
    ]);
    expect(logs).toEqual([
      { message: 'Photo storage operation failed', operation: 'init', errorCode: 'NoSuchBucket' },
    ]);
    expectNoSecretsInLogs();
  });

  it('a misconfigured bucket stops the start when required, after the log', async () => {
    s3.on(HeadBucketCommand).rejects(s3Error('NoSuchBucket', 404));
    const strict = new S3PhotoStorage(client, {
      bucket: BUCKET,
      failStartOnMisconfiguration: true,
    } as S3Settings);

    await expect(strict.onModuleInit()).rejects.toThrow('NoSuchBucket');

    expect(logs).toEqual([
      expect.objectContaining({ operation: 'init', errorCode: 'NoSuchBucket' }) as unknown,
    ]);
  });

  it('write puts photos/<key> only if absent', async () => {
    s3.on(PutObjectCommand).resolves({});
    const bytes = Buffer.from('webp');

    await storage.write(KEY, bytes);

    expect(s3.commandCalls(PutObjectCommand).map((call) => call.args[0].input)).toEqual([
      { Bucket: BUCKET, Key: `photos/${KEY}`, Body: bytes, IfNoneMatch: '*' },
    ]);
  });

  it.each([
    ['exists', s3Error('PreconditionFailed', 412)],
    ['ServiceUnavailable', s3Error('ServiceUnavailable', 503)],
    ['NoSuchBucket', s3Error('NoSuchBucket', 404)],
  ])('write failure is unavailable with the code %s', async (code, failure) => {
    s3.on(PutObjectCommand).rejects(failure);

    const writing = storage.write(KEY, Buffer.from('x'));

    await expect(writing).rejects.toBeInstanceOf(PhotoStorageUnavailableError);
    await expect(writing).rejects.toMatchObject({ errorCode: code });
    expect(logs).toEqual([
      expect.objectContaining({ operation: 'write', errorCode: code }) as unknown,
    ]);
    expectNoSecretsInLogs();
  });

  it.each(['../x', '.photo-storage', 'a/b', ''])('never requests the key %j', async (bad) => {
    await expect(storage.write(bad, Buffer.from('x'))).rejects.toMatchObject({
      errorCode: 'invalid_key',
    });
    await expect(storage.read(bad)).resolves.toEqual({ status: 'not_found' });
    await expect(storage.delete(bad)).resolves.toBe('not_found');

    expect(s3.calls()).toHaveLength(0);
  });

  it('read gives the stream', async () => {
    const body = Readable.from([Buffer.from('webp')]);
    s3.on(GetObjectCommand).resolves({ Body: body as unknown as GetObjectCommandOutput['Body'] });

    await expect(storage.read(KEY)).resolves.toEqual({ status: 'found', stream: body });

    expect(s3.commandCalls(GetObjectCommand)[0].args[0].input).toEqual({
      Bucket: BUCKET,
      Key: `photos/${KEY}`,
    });
  });

  it('read of a missing object is not_found, without a log', async () => {
    s3.on(GetObjectCommand).rejects(s3Error('NoSuchKey', 404));

    await expect(storage.read(KEY)).resolves.toEqual({ status: 'not_found' });
    expect(logs).toEqual([]);
  });

  it.each([
    ['AccessDenied', 403],
    ['NoSuchBucket', 404],
  ])('read failure %s is unavailable, the log has only the code', async (code, status) => {
    s3.on(GetObjectCommand).rejects(s3Error(code, status));

    await expect(storage.read(KEY)).resolves.toEqual({ status: 'unavailable' });

    expect(logs).toEqual([{ message: 'Photo storage read failed', errorCode: code }]);
  });

  it('delete of an existing object is deleted', async () => {
    s3.on(HeadObjectCommand).resolves({});
    s3.on(DeleteObjectCommand).resolves({});

    await expect(storage.delete(KEY)).resolves.toBe('deleted');

    expect(s3.commandCalls(DeleteObjectCommand)[0].args[0].input).toEqual({
      Bucket: BUCKET,
      Key: `photos/${KEY}`,
    });
  });

  it('delete of a missing object is not_found, DeleteObject still confirms the bucket', async () => {
    s3.on(HeadObjectCommand).rejects(s3Error('NotFound', 404));
    s3.on(DeleteObjectCommand).resolves({});

    await expect(storage.delete(KEY)).resolves.toBe('not_found');
    expect(s3.commandCalls(DeleteObjectCommand)).toHaveLength(1);
  });

  it('delete with a missing bucket is a failure', async () => {
    s3.on(HeadObjectCommand).rejects(s3Error('NotFound', 404));
    s3.on(DeleteObjectCommand).rejects(s3Error('NoSuchBucket', 404));

    await expect(storage.delete(KEY)).rejects.toMatchObject({ errorCode: 'NoSuchBucket' });
    expectNoSecretsInLogs();
  });

  it('delete with a refused HEAD is a failure and deletes nothing', async () => {
    s3.on(HeadObjectCommand).rejects(s3Error('AccessDenied', 403));

    await expect(storage.delete(KEY)).rejects.toMatchObject({ errorCode: 'AccessDenied' });
    expect(s3.commandCalls(DeleteObjectCommand)).toHaveLength(0);
  });

  const before = new Date('2026-01-01T12:00:00Z');
  const old = new Date('2026-01-01T10:00:00Z');
  const fresh = new Date('2026-01-01T12:30:00Z');

  it('listOlderThan gives a page of old photo keys, without the prefix, per LIST page', async () => {
    s3.on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [
          { Key: 'photos/old-1', LastModified: old },
          { Key: 'photos/fresh', LastModified: fresh },
          { Key: 'photos/sub/nested', LastModified: old },
        ],
        IsTruncated: true,
        NextContinuationToken: 'page-2',
      })
      .resolvesOnce({
        Contents: [
          { Key: 'photos/.hidden', LastModified: old },
          { Key: 'photos/old-2', LastModified: old },
        ],
        IsTruncated: false,
      });

    await expect(collect(storage.listOlderThan(before))).resolves.toEqual([['old-1'], ['old-2']]);

    expect(s3.commandCalls(ListObjectsV2Command).map((call) => call.args[0].input)).toEqual([
      expect.objectContaining({ Bucket: BUCKET, Prefix: 'photos/', MaxKeys: ORPHAN_PAGE_SIZE }),
      expect.objectContaining({ ContinuationToken: 'page-2' }),
    ]);
  });

  it('listOlderThan gives an empty page for a LIST page without old photos', async () => {
    s3.on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [{ Key: 'photos/fresh', LastModified: fresh }],
        IsTruncated: true,
        NextContinuationToken: 'page-2',
      })
      .resolvesOnce({
        Contents: [{ Key: 'photos/old-1', LastModified: old }],
        IsTruncated: false,
      });

    await expect(collect(storage.listOlderThan(before))).resolves.toEqual([[], ['old-1']]);
  });

  it('listOlderThan of an empty prefix gives one empty page', async () => {
    s3.on(ListObjectsV2Command).resolves({ IsTruncated: false });

    await expect(collect(storage.listOlderThan(before))).resolves.toEqual([[]]);
  });

  it('listOlderThan without old photos yields after each LIST page, so a scan can stop', async () => {
    s3.on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [{ Key: 'photos/fresh', LastModified: fresh }],
        IsTruncated: true,
        NextContinuationToken: 'page-2',
      })
      .resolves({ IsTruncated: false });
    const seen: string[][] = [];

    for await (const page of storage.listOlderThan(before)) {
      seen.push(page);
      break;
    }

    expect(seen).toEqual([[]]);
    expect(s3.commandCalls(ListObjectsV2Command)).toHaveLength(1);
  });

  it('listOlderThan failure is unavailable with the code', async () => {
    s3.on(ListObjectsV2Command).rejects(s3Error('AccessDenied', 403));

    await expect(collect(storage.listOlderThan(before))).rejects.toMatchObject({
      errorCode: 'AccessDenied',
    });
    expect(logs).toEqual([
      expect.objectContaining({ operation: 'list', errorCode: 'AccessDenied' }) as unknown,
    ]);
    expectNoSecretsInLogs();
  });

  it('listOlderThan gives the first page, then fails on the second', async () => {
    s3.on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [{ Key: 'photos/old-1', LastModified: old }],
        IsTruncated: true,
        NextContinuationToken: 'page-2',
      })
      .rejects(s3Error('ServiceUnavailable', 503));
    const seen: string[][] = [];

    const scan = async () => {
      for await (const page of storage.listOlderThan(before)) seen.push(page);
    };

    await expect(scan()).rejects.toMatchObject({ errorCode: 'ServiceUnavailable' });
    expect(seen).toEqual([['old-1']]);
    expectNoSecretsInLogs();
  });
});
