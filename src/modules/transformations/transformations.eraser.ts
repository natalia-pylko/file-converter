import { Injectable, OnModuleInit } from '@nestjs/common';

import type { EraseResult, UserDataEraser } from '@/core/erasure/erasure.types';
import { UserDataErasers } from '@/core/erasure/user-data-erasers';
import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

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
    await this.transformations.deleteByUserId(userId);
    return { status: 'succeeded' };
  }
}
