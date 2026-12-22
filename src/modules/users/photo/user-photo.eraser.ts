import { Injectable, OnModuleInit } from '@nestjs/common';

import type { EraseResult, UserDataEraser } from '@/core/erasure/erasure.types';
import { UserDataErasers } from '@/core/erasure/user-data-erasers';

import { PhotoStorage } from '../common/photo-storage';
import { PhotoStorageUnavailableError } from '../common/photo-storage.types';
import { UserStatus } from '../user-status.enum';
import { UsersService } from '../users.service';
import { StorageCleanupJobsRepository } from './cleanup/storage-cleanup-jobs.repository';

/**
 * The current photo and the replaced ones still waiting for cleanup. No transaction or row lock
 * around file I/O: `deleting` is final and refuses new uploads. A repeat finishes what is left and
 * succeeds also after the anonymization (course §1.3.5).
 */
@Injectable()
export class UserPhotoEraser implements UserDataEraser, OnModuleInit {
  readonly name = 'user_photo';
  readonly tables: readonly string[] = ['storage_cleanup_jobs'];

  constructor(
    private readonly erasers: UserDataErasers,
    private readonly users: UsersService,
    private readonly storage: PhotoStorage,
    private readonly jobs: StorageCleanupJobsRepository,
  ) {}

  onModuleInit(): void {
    this.erasers.register(this);
  }

  // The job id of the contract is not needed: the photos are found by the user alone.
  async eraseUserData(
    ...[userId]: Parameters<UserDataEraser['eraseUserData']>
  ): Promise<EraseResult> {
    const user = await this.users.findPhotoRefById(userId);
    // Irreversible: never touch the photo of a user who is not being deleted.
    if (user?.status !== UserStatus.Deleting && user?.status !== UserStatus.Deleted) {
      return { status: 'permanent_failure', code: 'user_not_deleting' };
    }
    let left = false;
    if (user.photoKey) {
      if (await this.remove(user.photoKey)) {
        // Only now: the link is the only record of the object.
        await this.users.setPhotoKey(userId, null);
      } else {
        left = true;
      }
    }
    for (const job of await this.jobs.findUnfinishedByUserId(userId)) {
      if (await this.remove(job.objectKey)) {
        await this.jobs.markSucceeded(job.id);
      } else {
        left = true;
      }
    }
    return left
      ? { status: 'retryable_failure', code: 'photo_storage_unavailable' }
      : { status: 'succeeded' };
  }

  /** False = the object is still there; one such object must not keep the others. */
  private async remove(key: string): Promise<boolean> {
    try {
      await this.storage.delete(key);
      return true;
    } catch (error) {
      if (error instanceof PhotoStorageUnavailableError) {
        return false;
      }
      throw error;
    }
  }
}
