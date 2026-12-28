import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';

import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';

import type { ConfigService } from '@/core/config/config.service';
import { createS3Client } from '@/core/storage/s3/create-s3-client';
import { S3MisconfiguredError } from '@/core/storage/s3/s3-misconfigured.error';
import { S3Settings } from '@/core/storage/s3/s3.settings';
import { PhotoStorageUnavailableError } from '@/modules/users/common/photo-storage.types';
import { S3PhotoStorage } from '@/modules/users/common/s3-photo-storage';
import { ResultStorageUnavailableError } from '@/modules/transformations/storage/result-storage-unavailable.error';
import { S3ResultStorage } from '@/modules/transformations/storage/s3-result-storage';

describe('S3 storage against MinIO (e2e)', () => {
  const bucket = `fc-test-${process.env.JEST_WORKER_ID}-${randomUUID().slice(0, 8)}`;
  let client: S3Client;
  let storage: S3ResultStorage;
  let key: string;

  const settingsWith = (overrides: Record<string, unknown> = {}): S3Settings => {
    const values: Record<string, unknown> = {
      S3_ENDPOINT: process.env.S3_ENDPOINT,
      S3_REGION: process.env.S3_REGION,
      S3_BUCKET: bucket,
      S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
      S3_FORCE_PATH_STYLE: true,
      S3_REQUEST_TIMEOUT_MS: 5000,
      ...overrides,
    };
    return new S3Settings({ get: (name: string) => values[name] } as ConfigService);
  };

  const keysOf = async (pages: AsyncIterable<string[]>): Promise<string[]> => {
    const keys: string[] = [];
    for await (const page of pages) keys.push(...page);
    return keys;
  };

  const save = (text: string): Promise<void> =>
    storage.save(key, Readable.from([Buffer.from(text)]), Buffer.byteLength(text));

  const read = async (): Promise<{ text: string; size: number } | 'not_found'> => {
    const file = await storage.read(key);
    if (file.status === 'not_found') return 'not_found';
    return { text: (await buffer(file.stream)).toString('utf8'), size: file.size };
  };

  const objectKeys = async (): Promise<string[]> => {
    const list = await client.send(new ListObjectsV2Command({ Bucket: bucket }));
    return (list.Contents ?? []).map((object) => object.Key as string);
  };

  beforeAll(async () => {
    client = createS3Client(settingsWith());
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    storage = new S3ResultStorage(client, settingsWith());
  });

  beforeEach(() => {
    key = randomUUID();
  });

  afterEach(async () => {
    for (const name of await objectKeys()) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: name }));
    }
  });

  afterAll(async () => {
    await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    client.destroy();
  });

  it('save then read returns the same bytes and the size', async () => {
    await save('result-bytes');

    await expect(read()).resolves.toEqual({ text: 'result-bytes', size: 12 });
    await expect(objectKeys()).resolves.toEqual([`results/${key}`]);
  });

  it('a repeated save of the key is success and keeps one object with the first content', async () => {
    await save('first');

    await expect(save('second content')).resolves.toBeUndefined();

    await expect(read()).resolves.toEqual({ text: 'first', size: 5 });
    await expect(objectKeys()).resolves.toEqual([`results/${key}`]);
  });

  it('a large stream of many chunks arrives whole', async () => {
    const chunks = Array.from({ length: 64 }, (_, n) => Buffer.alloc(16 * 1024, n));
    const expected = Buffer.concat(chunks);

    await storage.save(key, Readable.from(chunks), expected.length);

    const file = await storage.read(key);
    expect(file.status).toBe('found');
    if (file.status === 'found') {
      expect((await buffer(file.stream)).equals(expected)).toBe(true);
    }
  });

  it('read and delete of a missing object are not_found', async () => {
    await expect(read()).resolves.toBe('not_found');
    await expect(storage.delete(key)).resolves.toBe('not_found');
  });

  it('delete removes the object, a repeat is not_found', async () => {
    await save('x');

    await expect(storage.delete(key)).resolves.toBe('deleted');

    await expect(objectKeys()).resolves.toEqual([]);
    await expect(storage.delete(key)).resolves.toBe('not_found');
  });

  it('a missing bucket is a failure, not a missing object', async () => {
    const settings = settingsWith({ S3_BUCKET: `${bucket}-absent` });
    const absent = new S3ResultStorage(client, settings);

    await expect(absent.read(key)).rejects.toMatchObject({ errorCode: 'NoSuchBucket' });
    await expect(absent.delete(key)).rejects.toMatchObject({ errorCode: 'NoSuchBucket' });
  });

  it('a wrong password is unavailable with a code', async () => {
    const settings = settingsWith({ S3_SECRET_ACCESS_KEY: 'wrong-password' });
    const wrong = createS3Client(settings);
    const refused = new S3ResultStorage(wrong, settings);
    try {
      const reading = refused.read(key);

      await expect(reading).rejects.toBeInstanceOf(ResultStorageUnavailableError);
      await expect(reading).rejects.toMatchObject({ errorCode: 'SignatureDoesNotMatch' });
    } finally {
      wrong.destroy();
    }
  });

  describe('check on start in production', () => {
    const start = async (overrides: Record<string, unknown> = {}): Promise<void> => {
      const settings = settingsWith({ NODE_ENV: 'production', ...overrides });
      const own = createS3Client(settings);
      try {
        await new S3ResultStorage(own, settings).onModuleInit();
        await new S3PhotoStorage(own, settings).onModuleInit();
      } finally {
        own.destroy();
      }
    };

    it('starts with an existing bucket', async () => {
      await expect(start()).resolves.toBeUndefined();
    });

    it.each([
      ['a missing bucket', { S3_BUCKET: `${bucket}-absent` }],
      ['a wrong password', { S3_SECRET_ACCESS_KEY: 'wrong-password' }],
      ['an extra path in the endpoint', { S3_ENDPOINT: `${process.env.S3_ENDPOINT}/${bucket}` }],
    ])('does not start with %s', async (_case, overrides) => {
      await expect(start(overrides)).rejects.toBeInstanceOf(S3MisconfiguredError);
    });

    it('starts when the storage is unreachable', async () => {
      await expect(start({ S3_ENDPOINT: 'http://localhost:1' })).resolves.toBeUndefined();
    });
  });

  describe('photos', () => {
    let photos: S3PhotoStorage;
    const future = new Date('2100-01-01T00:00:00Z');
    const past = new Date('2000-01-01T00:00:00Z');

    beforeAll(() => {
      photos = new S3PhotoStorage(client, settingsWith());
    });

    const readPhoto = async (): Promise<string> => {
      const photo = await photos.read(key);
      return photo.status === 'found' ? (await buffer(photo.stream)).toString() : photo.status;
    };

    it('write then read returns the same bytes', async () => {
      await photos.write(key, Buffer.from('photo-bytes'));

      await expect(readPhoto()).resolves.toBe('photo-bytes');
      await expect(objectKeys()).resolves.toEqual([`photos/${key}`]);
    });

    it('a repeated write of the key is an error and keeps the first object', async () => {
      await photos.write(key, Buffer.from('first'));

      const repeat = photos.write(key, Buffer.from('second'));

      await expect(repeat).rejects.toBeInstanceOf(PhotoStorageUnavailableError);
      await expect(repeat).rejects.toMatchObject({ errorCode: 'exists' });
      await expect(readPhoto()).resolves.toBe('first');
    });

    it('delete removes the photo, a repeat is not_found', async () => {
      await photos.write(key, Buffer.from('x'));

      await expect(photos.delete(key)).resolves.toBe('deleted');

      await expect(readPhoto()).resolves.toBe('not_found');
      await expect(photos.delete(key)).resolves.toBe('not_found');
    });

    it('listOlderThan gives photo keys by age and never the results of the same bucket', async () => {
      await photos.write(key, Buffer.from('x'));
      await save('result');

      await expect(keysOf(photos.listOlderThan(future))).resolves.toEqual([key]);
      await expect(keysOf(photos.listOlderThan(past))).resolves.toEqual([]);
    });

    it('a missing bucket is a failure', async () => {
      const absent = new S3PhotoStorage(client, settingsWith({ S3_BUCKET: `${bucket}-absent` }));

      await expect(absent.read(key)).resolves.toEqual({ status: 'unavailable' });
      await expect(absent.delete(key)).rejects.toMatchObject({ errorCode: 'NoSuchBucket' });
      await expect(keysOf(absent.listOlderThan(future))).rejects.toMatchObject({
        errorCode: 'NoSuchBucket',
      });
    });
  });
});
