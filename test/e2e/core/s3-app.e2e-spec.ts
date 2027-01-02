import { S3_APP_BUCKET } from './s3-driver-env';

import { buffer } from 'node:stream/consumers';
import type { Readable } from 'node:stream';

import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import sharp from 'sharp';

import { ResultStorageWorker } from '@/modules/transformations/storage/result-storage.worker';

import { grant } from '../rbac/rbac-test-kit';
import {
  ConvertApp,
  convertForm,
  historyRows,
  postConvert,
  resetConvertWorld,
  startConvertApp,
} from '../transformations/convert-kit';
import { filePart, jpeg, photoKeyOf, putPhoto } from '../users/photo/photo-kit';
import { getAs, signIn } from '../users/users-kit';

const ROLE = 'scn-s3-owner';
const CSV = 'a,b\n1,2\n';

describe('the app on the s3 drivers (e2e)', () => {
  const client = new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
    },
    forcePathStyle: true,
  });
  let world: ConvertApp;
  let app: ConvertApp['app'];

  const objectKeys = async (): Promise<string[]> => {
    const list = await client.send(new ListObjectsV2Command({ Bucket: S3_APP_BUCKET }));
    return (list.Contents ?? []).map((object) => object.Key as string);
  };
  const objectBytes = async (key: string): Promise<Buffer> => {
    const object = await client.send(new GetObjectCommand({ Bucket: S3_APP_BUCKET, Key: key }));
    return buffer(object.Body as Readable);
  };
  const emptyBucket = async (): Promise<void> => {
    for (const key of await objectKeys()) {
      await client.send(new DeleteObjectCommand({ Bucket: S3_APP_BUCKET, Key: key }));
    }
  };

  beforeAll(async () => {
    await client.send(new CreateBucketCommand({ Bucket: S3_APP_BUCKET }));
    world = await startConvertApp([], 's3');
    app = world.app;
  });

  beforeEach(async () => {
    await resetConvertWorld(app);
    await grant(app, ROLE, 'transformations', ['history', 'download']);
    await grant(app, ROLE, 'users', ['read', 'update']);
  });

  afterEach(emptyBucket);

  afterAll(async () => {
    await world?.close();
    await client.send(new DeleteBucketCommand({ Bucket: S3_APP_BUCKET }));
    client.destroy();
  });

  it('a saved result is written under results/ and downloaded with the same bytes', async () => {
    const actor = await signIn(app, 'owner@example.com', [ROLE]);
    const converted = await postConvert(
      app,
      [...convertForm('csv', 'json', CSV), { name: 'save', value: 'true' }],
      actor,
    );
    expect(converted.statusCode).toBe(200);
    const id = converted.headers['x-transformation-id'] as string;

    await app.get(ResultStorageWorker).runOnce(new Date());

    const history = await getAs(app, '/api/transformations/history', actor);
    expect(history.json()).toMatchObject({
      items: [{ storageStatus: 'available', hasStoredFile: true }],
    });
    const res = await getAs(app, `/api/transformations/history/${id}/download`, actor);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(converted.body);
    const key = `results/${(await historyRows(app))[0].stored_file_key}`;
    expect(await objectKeys()).toEqual([key]);
    expect((await objectBytes(key)).toString('utf8')).toBe(converted.body);
  });

  it('an uploaded photo is written under photos/ and served from there', async () => {
    const actor = await signIn(app, 'owner@example.com', [ROLE]);

    const uploaded = await putPhoto(app, actor.id, [filePart(await jpeg(400, 300))], actor);

    expect(uploaded.statusCode).toBe(200);
    const key = `photos/${await photoKeyOf(app, actor.id)}`;
    expect(await objectKeys()).toEqual([key]);
    const photo = await getAs(app, `/users/${actor.id}/photo`, actor);
    expect(photo.statusCode).toBe(200);
    expect(await sharp(photo.rawPayload).metadata()).toMatchObject({ format: 'webp', width: 400 });
    expect(photo.rawPayload.equals(await objectBytes(key))).toBe(true);
  });
});
