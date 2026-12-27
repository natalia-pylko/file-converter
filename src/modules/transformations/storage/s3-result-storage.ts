import type { Readable } from 'node:stream';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { isUUID } from 'class-validator';

import { errorCodeOrName } from '@/core/logging/error-code';
import { classifyS3Error } from '@/core/storage/s3/classify-s3-error';
import type { S3Settings } from '@/core/storage/s3/s3.settings';

import { ResultStorage } from './result-storage';
import { resultStorageFailure } from './result-storage-failure';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import { RESULT_KEY_PREFIX } from './result-storage.constants';
import type { StoredFileDelete, StoredFileRead } from './result-storage.types';

/** S3-compatible storage: objects of one private bucket, shared by all instances. */
@Injectable()
export class S3ResultStorage extends ResultStorage implements OnModuleInit {
  private readonly logger = new Logger('Transformations');

  constructor(
    private readonly client: S3Client,
    private readonly settings: S3Settings,
  ) {
    super();
  }

  /** A failure does not stop the app: conversions work without the storage. */
  async onModuleInit(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.settings.bucket }));
    } catch (error) {
      this.storageFailure('init', error);
    }
  }

  async save(key: string, content: Readable, size: number): Promise<void> {
    try {
      const object = this.objectOf(key);
      try {
        await this.client.send(
          new PutObjectCommand({
            ...object,
            Body: content,
            ContentLength: size,
            // The server refuses to overwrite: a repeat keeps the first object.
            IfNoneMatch: '*',
          }),
        );
      } catch (error) {
        if (classifyS3Error(error).kind !== 'exists') throw this.storageFailure('save', error);
      }
    } finally {
      content.destroy();
    }
  }

  async read(key: string): Promise<StoredFileRead> {
    const object = this.objectOf(key);
    try {
      const { Body, ContentLength } = await this.client.send(new GetObjectCommand(object));
      return { status: 'found', stream: Body as Readable, size: ContentLength as number };
    } catch (error) {
      if (classifyS3Error(error).kind === 'not_found') return { status: 'not_found' };
      throw this.storageFailure('read', error);
    }
  }

  async delete(key: string): Promise<StoredFileDelete> {
    const object = this.objectOf(key);
    let found = true;
    try {
      await this.client.send(new HeadObjectCommand(object));
    } catch (error) {
      if (classifyS3Error(error).kind !== 'not_found') throw this.storageFailure('delete', error);
      found = false;
    }
    // Also after a 404: HEAD has no body, only DELETE tells a missing bucket from a missing object.
    try {
      await this.client.send(new DeleteObjectCommand(object));
    } catch (error) {
      throw this.storageFailure('delete', error);
    }
    return found ? 'deleted' : 'not_found';
  }

  /** An object name is never built from anything but a UUID. */
  private objectOf(key: string): { Bucket: string; Key: string } {
    if (!isUUID(key)) {
      throw new ResultStorageUnavailableError('invalid_key');
    }
    return { Bucket: this.settings.bucket, Key: `${RESULT_KEY_PREFIX}${key}` };
  }

  private storageFailure(operation: string, error: unknown): ResultStorageUnavailableError {
    const failure = classifyS3Error(error);
    const errorCode = failure.kind === 'failure' ? failure.code : errorCodeOrName(error);
    return resultStorageFailure(this.logger, operation, errorCode);
  }
}
