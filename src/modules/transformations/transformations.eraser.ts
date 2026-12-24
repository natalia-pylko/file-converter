import { Injectable, OnModuleInit } from '@nestjs/common';

import type { EraseResult, UserDataEraser } from '@/core/erasure/erasure.types';
import { UserDataErasers } from '@/core/erasure/user-data-erasers';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { deleteStoredFiles, removeStagedCopies } from './storage/delete-stored-files';
import { ResultStorageUnavailableError } from './storage/result-storage-unavailable.error';
import { ResultStaging } from './storage/result-staging';
import { ResultStorage } from './storage/result-storage';
import { ResultStorageAudit } from './storage/result-storage.audit';
import { TransformationsRepository } from './transformations.repository';

/** Deletes the conversion history of a user who is being deleted; a repeat finds nothing and succeeds. */
@Injectable()
export class TransformationsEraser implements UserDataEraser, OnModuleInit {
  readonly name = 'transformations';
  readonly tables: readonly string[] = ['transformations'];

  constructor(
    private readonly erasers: UserDataErasers,
    private readonly users: UsersService,
    private readonly transformations: TransformationsRepository,
    private readonly storage: ResultStorage,
    private readonly staging: ResultStaging,
    private readonly audit: ResultStorageAudit,
  ) {}

  onModuleInit(): void {
    this.erasers.register(this);
  }

  async eraseUserData(
    ...[userId]: Parameters<UserDataEraser['eraseUserData']>
  ): Promise<EraseResult> {
    const user = await this.users.findStatusById(userId);
    if (user?.status !== UserStatus.Deleting && user?.status !== UserStatus.Deleted) {
      return { status: 'permanent_failure', code: 'user_not_deleting' };
    }
    let objects = 0;
    try {
      await this.transformations.eraseUser(userId, async (rows) => {
        objects = rows.filter((row) => row.key !== null).length;
        const cleared = await deleteStoredFiles(this.storage, rows);
        if (cleared.size < objects) return false;
        await removeStagedCopies(this.staging, rows);
        return true;
      });
    } catch (error) {
      if (!(error instanceof ResultStorageUnavailableError)) throw error;
      return { status: 'retryable_failure', code: 'storage_unavailable' };
    }
    if (objects > 0) this.audit.deleted({ reason: 'user_deleted', userId, count: objects });
    return { status: 'succeeded' };
  }
}
