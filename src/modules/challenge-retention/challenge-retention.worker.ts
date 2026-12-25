import { Injectable, OnApplicationBootstrap } from '@nestjs/common';

import { BackgroundTasks } from '@/core/background/background-tasks';
import { HUNG_AFTER_MS } from '@/core/background/background-tasks.constants';
import { errorCodeOrName } from '@/core/logging/error-code';
import { LoginChallengesRepository } from '@/modules/auth/login/confirmation/challenge/login-challenges.repository';
import { DeletionChallengesRepository } from '@/modules/users/deletion/challenge/deletion-challenges.repository';
import { EmailChangeChallengesRepository } from '@/modules/users/email-change/challenge/email-change-challenges.repository';

import { ChallengeRetentionAudit } from './challenge-retention.audit';
import {
  CHALLENGE_RETENTION_BATCH,
  CHALLENGE_RETENTION_FIRST_RUN_DELAY_MS,
  CHALLENGE_RETENTION_MAX_BATCHES,
  CHALLENGE_RETENTION_TASK,
} from './challenge-retention.constants';
import { ChallengeRetentionSettings } from './challenge-retention.settings';

const DAY_MS = 24 * 60 * 60 * 1000;

interface ChallengeTable {
  name: string;
  deleteSentBefore(before: Date, limit: number): Promise<number>;
}

/** Old login, email change and deletion attempts go on a timer, open ones too. */
@Injectable()
export class ChallengeRetentionWorker implements OnApplicationBootstrap {
  private readonly tables: readonly ChallengeTable[];

  constructor(
    login: LoginChallengesRepository,
    emailChange: EmailChangeChallengesRepository,
    deletion: DeletionChallengesRepository,
    private readonly settings: ChallengeRetentionSettings,
    private readonly tasks: BackgroundTasks,
    private readonly audit: ChallengeRetentionAudit,
  ) {
    this.tables = [
      { name: 'login_challenges', deleteSentBefore: (b, l) => login.deleteSentBefore(b, l) },
      {
        name: 'email_change_challenges',
        deleteSentBefore: (b, l) => emailChange.deleteSentBefore(b, l),
      },
      { name: 'deletion_challenges', deleteSentBefore: (b, l) => deletion.deleteSentBefore(b, l) },
    ];
  }

  onApplicationBootstrap(): void {
    if (!this.settings.enabled) return;
    this.tasks.start({
      name: CHALLENGE_RETENTION_TASK,
      intervalMs: this.settings.intervalMs,
      firstRunDelayMs: CHALLENGE_RETENTION_FIRST_RUN_DELAY_MS,
      hungAfterMs: HUNG_AFTER_MS,
      run: (signal) => this.runOnce(new Date(), signal),
      // runOnce reports per table; this catches only a bug outside that loop.
      onError: (error) => this.audit.failed('all', errorCodeOrName(error)),
    });
  }

  /** Deletes what is past retention in every table; returns how many rows in total. */
  async runOnce(now = new Date(), signal?: AbortSignal): Promise<number> {
    const before = new Date(now.getTime() - this.settings.days * DAY_MS);
    let total = 0;
    for (const table of this.tables) {
      if (signal?.aborted) break;
      total += await this.cleanTable(table, before, signal);
    }
    return total;
  }

  /** A failure of one table is logged and does not stop the others. */
  private async cleanTable(
    table: ChallengeTable,
    before: Date,
    signal?: AbortSignal,
  ): Promise<number> {
    const startedAt = Date.now();
    let deleted = 0;
    try {
      for (let batch = 0; batch < CHALLENGE_RETENTION_MAX_BATCHES && !signal?.aborted; batch += 1) {
        const count = await table.deleteSentBefore(before, CHALLENGE_RETENTION_BATCH);
        deleted += count;
        if (count < CHALLENGE_RETENTION_BATCH) break;
      }
    } catch (error) {
      this.audit.failed(table.name, errorCodeOrName(error));
    } finally {
      // Batches done before a failure are deleted for good, so they are logged too.
      if (deleted > 0) this.audit.deleted(table.name, deleted, Date.now() - startedAt);
    }
    return deleted;
  }
}
