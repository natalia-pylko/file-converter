import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { Repository } from 'typeorm';

import { isUniqueViolation } from '@/core/database/postgres-errors';
import { WITH_ROW_LOCK } from '@/core/database/row-lock';

import { User, USERS_EMAIL_UNIQUE } from './user.entity';
import { EmailTakenException } from './users.exceptions';
import { PhotoRef, ProfileChanges, ProfileRow } from './users.types';
import { UserStatus } from './user-status.enum';

/** The seven profile columns. `photoKey` is hidden by default, so every column is listed. */
const PROFILE_COLUMNS = {
  id: true,
  email: true,
  displayName: true,
  photoKey: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type CreateUserData = Pick<User, 'email' | 'status'> & { passwordHash: string };

/** The only place that writes to the `users` table. */
@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  /** No `findOne` pre-check: two concurrent requests would both pass it; UNIQUE decides. */
  async create(data: CreateUserData): Promise<User> {
    try {
      return await this.users.save(this.users.create(data));
    } catch (error) {
      if (isUniqueViolation(error, USERS_EMAIL_UNIQUE)) {
        throw new EmailTakenException();
      }
      throw error;
    }
  }

  /** `email` must already be normalized (the DTO does it). Password hash is not selected. */
  findByEmail(email: string): Promise<User | null> {
    return this.users.findOneBy({ email });
  }

  /** Early answer of the email change start; UNIQUE still decides at the write. `email` normalized. */
  isEmailTaken(email: string): Promise<boolean> {
    return this.users.existsBy({ email });
  }

  /** Login only: the one read that selects the password hash. `email` must be normalized. */
  findForLogin(email: string): Promise<Pick<User, 'id' | 'status' | 'passwordHash'> | null> {
    return this.users.findOne({
      where: { email },
      select: { id: true, status: true, passwordHash: true },
    });
  }

  /** For the per-request session check: only the two columns it needs. A non-UUID id is no user: no query. */
  findStatusById(id: string): Promise<Pick<User, 'id' | 'status'> | null> {
    if (!isUUID(id)) {
      return Promise.resolve(null);
    }
    return this.users.findOne({ where: { id }, select: { id: true, status: true } });
  }

  /** FOR UPDATE: a parallel status change waits for the caller's COMMIT. Needs @Transactional. Email: for a resent letter. */
  findStatusByIdWithLock(id: string): Promise<Pick<User, 'id' | 'status' | 'email'> | null> {
    return this.users.findOne({
      where: { id },
      select: { id: true, status: true, email: true },
      lock: WITH_ROW_LOCK,
    });
  }

  /** The profile columns. A non-UUID id is no user: no query. */
  findProfileById(id: string): Promise<ProfileRow | null> {
    if (!isUUID(id)) {
      return Promise.resolve(null);
    }
    return this.users.findOne({
      where: { id },
      select: PROFILE_COLUMNS,
    });
  }

  /** FOR UPDATE: the PATCH that holds the row decides; parallel ones wait. Needs @Transactional. */
  findProfileByIdWithLock(id: string): Promise<ProfileRow | null> {
    if (!isUUID(id)) {
      return Promise.resolve(null);
    }
    return this.users.findOne({
      where: { id },
      select: PROFILE_COLUMNS,
      lock: WITH_ROW_LOCK,
    });
  }

  /** One UPDATE of the given columns (TypeORM sets `updated_at`). UNIQUE decides a taken email. */
  async applyProfileChanges(id: string, changes: ProfileChanges): Promise<void> {
    try {
      await this.users.update({ id }, changes);
    } catch (error) {
      if (isUniqueViolation(error, USERS_EMAIL_UNIQUE)) {
        throw new EmailTakenException();
      }
      throw error;
    }
  }

  /**
   * Email change confirm, inside the caller's transaction: a SAVEPOINT around the UPDATE. A taken
   * address rolls back only this write, so the caller can still close its challenge as
   * `email_conflict` and commit that. `manager.transaction` on the transaction's own query runner
   * becomes SAVEPOINT; `@Transactional(NESTED)` would open a second connection instead.
   * Called without an outer transaction it would run as its own transaction (no savepoint).
   */
  async changeEmail(id: string, email: string): Promise<void> {
    try {
      await this.users.manager.transaction((manager) => manager.update(User, { id }, { email }));
    } catch (error) {
      if (isUniqueViolation(error, USERS_EMAIL_UNIQUE)) {
        throw new EmailTakenException();
      }
      throw error;
    }
  }

  /** Photo upload and clearing, inside the caller's transaction (TypeORM sets `updated_at`). */
  async setPhotoKey(id: string, photoKey: string | null): Promise<void> {
    await this.users.update({ id }, { photoKey });
  }

  /** For the photo route: only what decides whether and which object to read. */
  findPhotoRefById(id: string): Promise<PhotoRef | null> {
    if (!isUUID(id)) {
      return Promise.resolve(null);
    }
    return this.users.findOne({
      where: { id },
      select: { id: true, status: true, photoKey: true },
    });
  }

  /** Deletion accepted, inside the caller's transaction: login and refresh stop at once. */
  async markDeleting(id: string): Promise<void> {
    await this.users.update({ id }, { status: UserStatus.Deleting });
  }

  /** One UPDATE: ck_users_deleted_anonymized rejects a half-anonymized row. */
  async anonymize(id: string, tombstoneEmail: string): Promise<void> {
    await this.users.update(
      { id },
      {
        email: tombstoneEmail,
        displayName: null,
        photoKey: null,
        passwordHash: null,
        status: UserStatus.Deleted,
      },
    );
  }

  /** Pending → active; null for any other status. Runs inside the caller's transaction. */
  async activatePending(id: string): Promise<User | null> {
    const { affected } = await this.users.update(
      { id, status: UserStatus.Pending },
      { status: UserStatus.Active },
    );
    if (affected !== 1) {
      return null;
    }
    return this.users.findOneByOrFail({ id });
  }
}
