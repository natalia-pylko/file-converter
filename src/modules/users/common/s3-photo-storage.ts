import type { Readable } from 'node:stream';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  paginateListObjectsV2,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { errorCodeOrName } from '@/core/logging/error-code';
import { checkS3Bucket } from '@/core/storage/s3/check-s3-bucket';
import { classifyS3Error } from '@/core/storage/s3/classify-s3-error';
import type { S3Settings } from '@/core/storage/s3/s3.settings';

import { isPhotoKey } from './is-photo-key';
import { PhotoStorage } from './photo-storage';
import { photoStorageFailure } from './photo-storage-failure';
import { ORPHAN_PAGE_SIZE, PHOTO_KEY_PREFIX } from './photo-storage.constants';
import {
  type PhotoDeleteResult,
  type PhotoReadResult,
  PhotoStorageUnavailableError,
} from './photo-storage.types';

/** S3-compatible storage: objects of one private bucket, shared by all instances. */
@Injectable()
export class S3PhotoStorage extends PhotoStorage implements OnModuleInit {
  private readonly logger = new Logger(S3PhotoStorage.name);

  constructor(
    private readonly client: S3Client,
    private readonly settings: S3Settings,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    await checkS3Bucket(this.client, this.settings, (error) => this.storageFailure('init', error));
  }

  async read(key: string): Promise<PhotoReadResult> {
    if (!isPhotoKey(key)) {
      return { status: 'not_found' };
    }
    try {
      const { Body } = await this.client.send(new GetObjectCommand(this.objectOf(key)));
      return { status: 'found', stream: Body as Readable };
    } catch (error) {
      if (classifyS3Error(error).kind === 'not_found') return { status: 'not_found' };
      this.logger.warn({ message: 'Photo storage read failed', errorCode: this.codeOf(error) });
      return { status: 'unavailable' };
    }
  }

  async write(key: string, bytes: Buffer): Promise<void> {
    if (!isPhotoKey(key)) {
      throw new PhotoStorageUnavailableError('invalid_key');
    }
    try {
      await this.client.send(
        // The server refuses to overwrite an existing key.
        new PutObjectCommand({ ...this.objectOf(key), Body: bytes, IfNoneMatch: '*' }),
      );
    } catch (error) {
      const code = classifyS3Error(error).kind === 'exists' ? 'exists' : this.codeOf(error);
      throw photoStorageFailure(this.logger, 'write', code);
    }
  }

  async delete(key: string): Promise<PhotoDeleteResult> {
    if (!isPhotoKey(key)) {
      return 'not_found';
    }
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

  async *listOlderThan(before: Date): AsyncGenerator<string[]> {
    const pages = paginateListObjectsV2(
      { client: this.client, pageSize: ORPHAN_PAGE_SIZE },
      { Bucket: this.settings.bucket, Prefix: PHOTO_KEY_PREFIX },
    );
    try {
      for await (const { Contents = [] } of pages) {
        const keys: string[] = [];
        for (const { Key, LastModified } of Contents) {
          const key = (Key as string).slice(PHOTO_KEY_PREFIX.length);
          if (isPhotoKey(key) && (LastModified as Date) < before) keys.push(key);
        }
        if (keys.length > 0) yield keys;
      }
    } catch (error) {
      throw this.storageFailure('list', error);
    }
  }

  private objectOf(key: string): { Bucket: string; Key: string } {
    return { Bucket: this.settings.bucket, Key: `${PHOTO_KEY_PREFIX}${key}` };
  }

  private codeOf(error: unknown): string {
    const failure = classifyS3Error(error);
    return failure.kind === 'failure' ? failure.code : errorCodeOrName(error);
  }

  private storageFailure(operation: string, error: unknown): PhotoStorageUnavailableError {
    return photoStorageFailure(this.logger, operation, this.codeOf(error));
  }
}
