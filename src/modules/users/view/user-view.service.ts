import type { Readable } from 'node:stream';

import { HttpException, Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseEndpoint, isDatabaseUnavailable } from '@/core/database/postgres-errors';

import { hasVisiblePhoto, projectSafeProfile } from '../common/project-safe-profile';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { PhotoStorage } from '../common/photo-storage';
import { UsersSettings } from '../common/users-settings';
import { UserNotFoundException } from '../users.exceptions';
import { UsersService } from '../users.service';
import { PhotoStorageException } from './user-view.exceptions';
import { ReadContext } from './user-view.types';
import { UsersAudit } from './users-audit';

/** The lookups behind the two read routes. Runs only after `UserReadAccess` let the actor in. */
@Injectable()
export class UserViewService {
  private readonly db: DatabaseEndpoint;

  constructor(
    private readonly users: UsersService,
    private readonly storage: PhotoStorage,
    private readonly settings: UsersSettings,
    private readonly audit: UsersAudit,
    config: ConfigService,
  ) {
    this.db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
  }

  async getProfile(userId: string, ctx: ReadContext): Promise<SafeProfileDto> {
    const started = Date.now();
    const row = await this.lookup(userId, ctx, () => this.users.findProfileById(userId));
    if (!row) {
      this.audit.notFound(this.fields(ctx, userId, started));
      throw new UserNotFoundException();
    }
    this.logForeignRead(ctx, userId, started);
    return projectSafeProfile(row, this.settings.publicApiBaseUrl);
  }

  /** 404 without touching the storage when there is nothing to serve; 503 when the object should exist. */
  async openPhoto(userId: string, ctx: ReadContext): Promise<Readable> {
    const started = Date.now();
    const ref = await this.lookup(userId, ctx, () => this.users.findPhotoRefById(userId));
    if (!ref || !hasVisiblePhoto(ref.status, ref.photoKey)) {
      this.audit.notFound(this.fields(ctx, userId, started));
      throw new UserNotFoundException();
    }

    const result = await this.storage.read(ref.photoKey as string);
    if (result.status === 'not_found') {
      this.audit.photoInconsistent(this.fields(ctx, userId, started));
      throw new PhotoStorageException();
    }
    if (result.status === 'unavailable') {
      this.audit.unavailable('storage', this.fields(ctx, userId, started));
      throw new PhotoStorageException();
    }
    // Headers are already sent when a stream fails midway: only the monitoring can still hear about it.
    result.stream.once('error', () =>
      this.audit.unavailable('storage', this.fields(ctx, userId, started)),
    );
    this.logForeignRead(ctx, userId, started);
    return result.stream;
  }

  private async lookup<T>(userId: string, ctx: ReadContext, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      // HttpExceptionFilter answers 503 for a lost database; here it only gets logged.
      if (!(error instanceof HttpException) && isDatabaseUnavailable(error, this.db)) {
        this.audit.unavailable('database', this.fields(ctx, userId));
      }
      throw error;
    }
  }

  private logForeignRead(ctx: ReadContext, userId: string, started: number): void {
    if (ctx.kind === 'foreign') {
      this.audit.foreignRead(this.fields(ctx, userId, started));
    }
  }

  private fields(ctx: ReadContext, targetUserId: string, started?: number) {
    return {
      ...ctx,
      targetUserId,
      ...(started !== undefined && { durationMs: Date.now() - started }),
    };
  }
}
