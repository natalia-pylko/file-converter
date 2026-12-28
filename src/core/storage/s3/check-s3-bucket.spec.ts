import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';

import { checkS3Bucket } from './check-s3-bucket';
import { S3MisconfiguredError } from './s3-misconfigured.error';
import type { S3Settings } from './s3.settings';

const BUCKET = 'secret-bucket';

const settings = (failStartOnMisconfiguration: boolean): S3Settings =>
  ({ bucket: BUCKET, failStartOnMisconfiguration }) as S3Settings;

const notFound = Object.assign(new Error(`no ${BUCKET}`), {
  name: 'NotFound',
  $metadata: { httpStatusCode: 404 },
});

describe('checkS3Bucket', () => {
  const client = new S3Client({ region: 'us-east-1' });
  const s3 = mockClient(client);
  let onFailure: jest.Mock;

  beforeEach(() => {
    s3.reset();
    onFailure = jest.fn();
  });

  it('asks for the configured bucket and reports nothing on success', async () => {
    s3.on(HeadBucketCommand).resolves({});

    await expect(checkS3Bucket(client, settings(true), onFailure)).resolves.toBeUndefined();

    expect(s3.commandCalls(HeadBucketCommand).map((call) => call.args[0].input)).toEqual([
      { Bucket: BUCKET },
    ]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('reports, then throws with only the code, when the start must fail', async () => {
    s3.on(HeadBucketCommand).rejects(notFound);

    const error: unknown = await checkS3Bucket(client, settings(true), onFailure).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(S3MisconfiguredError);
    expect(error).toMatchObject({ errorCode: 'NotFound' });
    expect((error as Error).message).toContain('NotFound');
    expect((error as Error).message).not.toContain(BUCKET);
    expect(onFailure).toHaveBeenCalledWith(notFound);
  });

  it('only reports a misconfiguration when the start must not fail', async () => {
    s3.on(HeadBucketCommand).rejects(notFound);

    await expect(checkS3Bucket(client, settings(false), onFailure)).resolves.toBeUndefined();

    expect(onFailure).toHaveBeenCalledWith(notFound);
  });

  it('only reports a network error even when the start must fail', async () => {
    const refused = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
    s3.on(HeadBucketCommand).rejects(refused);

    await expect(checkS3Bucket(client, settings(true), onFailure)).resolves.toBeUndefined();

    expect(onFailure).toHaveBeenCalledWith(refused);
  });
});
