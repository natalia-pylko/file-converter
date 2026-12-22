import { HttpException, Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseEndpoint, isDatabaseUnavailable } from '@/core/database/postgres-errors';

import { PhotoStorage } from '../common/photo-storage';
import { PhotoStorageUnavailableError } from '../common/photo-storage.types';
import { projectSafeProfile } from '../common/project-safe-profile';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { UsersSettings } from '../common/users-settings';
import { UserStatus } from '../user-status.enum';
import { UserNotEditableException, UserNotFoundException } from '../users.exceptions';
import { UsersService } from '../users.service';
import type { ProfileRow } from '../users.types';
import { CleanupJobReason } from './cleanup/cleanup-job-reason.enum';
import { StorageCleanupJobsRepository } from './cleanup/storage-cleanup-jobs.repository';
import { generatePhotoKey } from './image/generate-photo-key';
import { normalizePhoto } from './image/normalize-photo';
import type { PhotoUpload } from './read-photo-upload';
import { UserPhotoAudit } from './user-photo.audit';
import {
  InvalidPhotoException,
  PhotoStorageUnavailableException,
  PhotoTooLargeException,
  UnsupportedPhotoTypeException,
} from './user-photo.exceptions';
import type { PhotoContext, PhotoLogFields, PhotoRejection } from './user-photo.types';

const EDITABLE: readonly UserStatus[] = [UserStatus.Active, UserStatus.Blocked];

/**
 * Course 3.1.5 §1.3.4: the new object is written before the database changes; one transaction then
 * swaps `photo_key` and queues the old object for cleanup. Deleting objects is the worker's job.
 */
@Injectable()
export class UserPhotoService {
  private readonly db: DatabaseEndpoint;

  constructor(
    private readonly users: UsersService,
    private readonly storage: PhotoStorage,
    private readonly jobs: StorageCleanupJobsRepository,
    private readonly settings: UsersSettings,
    private readonly audit: UserPhotoAudit,
    config: ConfigService,
  ) {
    this.db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
  }

  /** `readUpload` runs here, after the access checks of the controller: no right, no parsing. */
  async replace(
    targetUserId: string,
    readUpload: () => Promise<PhotoUpload>,
    ctx: PhotoContext,
  ): Promise<SafeProfileDto> {
    const started = Date.now();
    const log: PhotoLogFields = { ...ctx, targetUserId };
    try {
      const upload = await readUpload();
      const photo = await normalizePhoto(upload.bytes, upload.mimetype);
      const key = generatePhotoKey();
      await this.write(key, photo);

      let outcome: { row: ProfileRow; replaced: boolean };
      try {
        outcome = await this.swapPhotoKey(targetUserId, key);
      } catch (error) {
        // A lost connection may hide a COMMIT that went through: then the profile points to the
        // object, so it stays for the orphan scan. Any other failure rolled back: remove it now.
        if (!isDatabaseUnavailable(error, this.db)) {
          await this.discard(key, log);
        }
        throw error;
      }
      this.audit.uploaded(outcome.replaced, {
        ...log,
        sizeBytes: photo.length,
        durationMs: Date.now() - started,
      });
      return projectSafeProfile(outcome.row, this.settings.publicApiBaseUrl);
    } catch (error) {
      this.logFailure(error, { ...log, durationMs: Date.now() - started });
      throw error;
    }
  }

  /**
   * Course 3.1.5 §1.3.5: the link goes at once, the object later (cleanup job). Storage is not called,
   * so its outage never brings the link back. No photo → no write, `updatedAt` stays.
   */
  async clear(targetUserId: string, ctx: PhotoContext): Promise<void> {
    const started = Date.now();
    const log: PhotoLogFields = { ...ctx, targetUserId };
    try {
      const changed = await this.dropPhotoKey(targetUserId);
      this.audit.cleared(changed, { ...log, durationMs: Date.now() - started });
    } catch (error) {
      this.logFailure(error, { ...log, durationMs: Date.now() - started });
      throw error;
    }
  }

  @Transactional()
  private async dropPhotoKey(targetUserId: string): Promise<boolean> {
    const row = await this.lockEditable(targetUserId);
    if (!row.photoKey) {
      return false;
    }
    await this.users.setPhotoKey(targetUserId, null);
    await this.jobs.enqueue(row.photoKey, CleanupJobReason.PhotoCleared, new Date(), targetUserId);
    return true;
  }

  private async write(key: string, photo: Buffer): Promise<void> {
    try {
      await this.storage.write(key, photo);
    } catch (error) {
      if (error instanceof PhotoStorageUnavailableError) {
        throw new PhotoStorageUnavailableException();
      }
      throw error;
    }
  }

  @Transactional()
  private async swapPhotoKey(
    targetUserId: string,
    key: string,
  ): Promise<{ row: ProfileRow; replaced: boolean }> {
    const row = await this.lockEditable(targetUserId);
    await this.users.setPhotoKey(targetUserId, key);
    // Same transaction: either the profile points to the new object and the old one is queued, or neither.
    if (row.photoKey) {
      await this.jobs.enqueue(
        row.photoKey,
        CleanupJobReason.PhotoReplaced,
        new Date(),
        targetUserId,
      );
    }
    // Row still locked: reads the `updated_at` the database just set.
    return { row: await this.lockEditable(targetUserId), replaced: Boolean(row.photoKey) };
  }

  /** FOR UPDATE, then the status: a parallel block or delete waits, or has already won. */
  private async lockEditable(targetUserId: string): Promise<ProfileRow> {
    const row = await this.users.findProfileByIdWithLock(targetUserId);
    if (!row) {
      throw new UserNotFoundException();
    }
    if (!EDITABLE.includes(row.status)) {
      throw new UserNotEditableException();
    }
    return row;
  }

  private async discard(key: string, log: PhotoLogFields): Promise<void> {
    try {
      await this.storage.delete(key);
    } catch (error) {
      const errorCode = error instanceof PhotoStorageUnavailableError ? error.errorCode : 'unknown';
      this.audit.discardFailed({ ...log, errorCode });
    }
  }

  private logFailure(error: unknown, fields: PhotoLogFields): void {
    const reason = rejectionOf(error);
    if (reason) {
      this.audit.rejected(reason, fields);
    } else if (error instanceof PhotoStorageUnavailableException) {
      this.audit.unavailable('storage', fields);
    } else if (!(error instanceof HttpException) && isDatabaseUnavailable(error, this.db)) {
      this.audit.unavailable('database', fields);
    }
  }
}

function rejectionOf(error: unknown): PhotoRejection | null {
  if (error instanceof InvalidPhotoException) return error.reason;
  if (error instanceof PhotoTooLargeException) return 'too_large';
  if (error instanceof UnsupportedPhotoTypeException) return 'unsupported_type';
  if (error instanceof UserNotFoundException) return 'not_found';
  if (error instanceof UserNotEditableException) return 'not_editable';
  return null;
}
