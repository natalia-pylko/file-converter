import { HttpException, Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseEndpoint, isDatabaseUnavailable } from '@/core/database/postgres-errors';
import { LoginChallengeRevoker } from '@/modules/auth/login/confirmation/challenge/login-challenge.revoker';
import { PolicyChangeRunner } from '@/modules/rbac/admin/common/policy-change.runner';
import { LastRbacManagerException } from '@/modules/rbac/admin/common/rbac-admin.exceptions';

import { projectSafeProfile } from '../common/project-safe-profile';
import { SafeProfileDto } from '../common/safe-profile.dto';
import { UsersSettings } from '../common/users-settings';
import { DeletionChallengeRevoker } from '../deletion/challenge/deletion-challenge.revoker';
import { UserStatus } from '../user-status.enum';
import {
  EmailTakenException,
  UserNotEditableException,
  UserNotFoundException,
} from '../users.exceptions';
import { UsersService } from '../users.service';
import { EmailChangeChallengeRevoker } from '../email-change/challenge/email-change-challenge.revoker';
import { ProfileChanges } from '../users.types';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserUpdateAudit } from './user-update.audit';
import {
  UpdateContext,
  UpdatedField,
  UpdateLogFields,
  UpdateOutcome,
  UpdateRejection,
} from './user-update.types';

const EDITABLE: readonly UserStatus[] = [UserStatus.Active, UserStatus.Blocked];

/**
 * Course 3.1.5 PATCH after the access checks. Lock order: policy (only for `blocked`) → user row →
 * the user's challenges. Registration confirm and RBAC writes also take the policy before the user.
 */
@Injectable()
export class UserUpdateService {
  private readonly db: DatabaseEndpoint;

  constructor(
    private readonly users: UsersService,
    private readonly runner: PolicyChangeRunner,
    private readonly loginChallenges: LoginChallengeRevoker,
    private readonly emailChanges: EmailChangeChallengeRevoker,
    private readonly deletionChallenges: DeletionChallengeRevoker,
    private readonly settings: UsersSettings,
    private readonly audit: UserUpdateAudit,
    config: ConfigService,
  ) {
    this.db = { host: config.get('POSTGRES_HOST'), port: config.get('POSTGRES_PORT') };
  }

  async update(
    targetUserId: string,
    body: UpdateUserDto,
    ctx: UpdateContext,
  ): Promise<SafeProfileDto> {
    const started = Date.now();
    const log = { ...ctx, targetUserId };
    let outcome: UpdateOutcome;
    try {
      // Blocking can take the last RBAC admin away: the runner locks the policy first and checks after.
      outcome =
        body.status === UserStatus.Blocked
          ? await this.runner.run(() => this.apply(targetUserId, body))
          : await this.apply(targetUserId, body);
    } catch (error) {
      this.logFailure(error, { ...log, durationMs: Date.now() - started });
      throw error;
    }

    const fields = { ...log, fields: outcome.changed, durationMs: Date.now() - started };
    if (outcome.changed.length === 0) {
      this.audit.unchanged(fields);
    } else {
      this.audit.updated(fields);
    }
    if (outcome.row.status !== outcome.previousStatus) {
      this.audit.statusChanged(outcome.previousStatus, outcome.row.status, fields);
    }
    return projectSafeProfile(outcome.row, this.settings.publicApiBaseUrl);
  }

  @Transactional()
  private async apply(targetUserId: string, body: UpdateUserDto): Promise<UpdateOutcome> {
    const row = await this.users.findProfileByIdWithLock(targetUserId);
    if (!row) {
      throw new UserNotFoundException();
    }
    if (!EDITABLE.includes(row.status)) {
      throw new UserNotEditableException();
    }

    const changes: ProfileChanges = {};
    if (body.displayName !== undefined && body.displayName !== row.displayName) {
      changes.displayName = body.displayName;
    }
    if (body.email !== undefined && body.email !== row.email) {
      changes.email = body.email;
    }
    if (body.status !== undefined && body.status !== row.status) {
      changes.status = body.status;
    }
    const changed = Object.keys(changes) as UpdatedField[];
    // Nothing differs: no UPDATE, so `updatedAt` stays as it was.
    if (changed.length === 0) {
      return { row, changed, previousStatus: row.status };
    }

    await this.users.applyProfileChanges(targetUserId, changes);
    // Same transaction, after the user row (lock order: policy → user → challenges).
    // Email and `blocked` in one PATCH: the email reasons win in the log; every code stops either way.
    if (changes.email !== undefined) {
      // Course 1.3.1 step 11: an old self-service letter must not change the email again.
      await this.emailChanges.revokeForAdminOverride(targetUserId);
      // A login or deletion code sent to the old address must not work either.
      await this.loginChallenges.revokeForEmailChange(targetUserId);
      await this.deletionChallenges.revokeForEmailChange(targetUserId);
    }
    if (changes.status === UserStatus.Blocked) {
      // Access and refresh already stop on the status; emailed codes must stop too (course step 12).
      await this.loginChallenges.revokeForInactiveUser(targetUserId);
      await this.emailChanges.revokeForInactiveUser(targetUserId);
      await this.deletionChallenges.revokeForInactiveUser(targetUserId);
    }
    // Same transaction, row still locked: reads the new `updated_at` set by the database.
    const updated = await this.users.findProfileByIdWithLock(targetUserId);
    if (!updated) {
      throw new UserNotFoundException();
    }
    return { row: updated, changed, previousStatus: row.status };
  }

  private logFailure(error: unknown, fields: UpdateLogFields): void {
    const reason = rejectionOf(error);
    if (reason) {
      this.audit.rejected(reason, fields);
    } else if (!(error instanceof HttpException) && isDatabaseUnavailable(error, this.db)) {
      this.audit.unavailable(fields);
    }
  }
}

function rejectionOf(error: unknown): UpdateRejection | null {
  if (error instanceof UserNotFoundException) return 'not_found';
  if (error instanceof UserNotEditableException) return 'not_editable';
  if (error instanceof EmailTakenException) return 'email_taken';
  if (error instanceof LastRbacManagerException) return 'last_manager';
  return null;
}
