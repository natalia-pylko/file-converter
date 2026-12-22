import { BeforeApplicationShutdown, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { UserDataCoverageCheck } from '@/core/erasure/user-data-coverage.check';
import { UserDataErasers } from '@/core/erasure/user-data-erasers';

import { DeletionAudit } from '../deletion.audit';
import type { ClaimedDeletionJob } from '../deletion.types';
import { DeletionJobStatus } from '../job/deletion-job-status.enum';
import { DeletionJobsRepository } from '../job/deletion-jobs.repository';
import { UserAnonymizer } from '../user-anonymizer';
import {
  DELETION_INTERVAL_NAME,
  MAX_ATTEMPTS,
  MAX_JOBS_PER_TICK,
  RETRY_DELAY_MS,
  SHUTDOWN_WAIT_MS,
} from './deletion-worker.constants';
import { DeletionWorkerSettings } from './deletion-worker.settings';

interface AttemptFailure {
  code: string;
  permanent: boolean;
}

/** Course 3.1.6 §1.3.5. Safe with several instances: a job is leased, writes check the lease. */
@Injectable()
export class DeletionWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  /** A tick still running makes the next one skip: no overlap within one instance. */
  private current: Promise<void> | null = null;
  private stopping = false;
  private tickStartedAt = 0;
  private hungTickReported = false;
  private notReadyReported = false;

  constructor(
    private readonly jobs: DeletionJobsRepository,
    private readonly erasers: UserDataErasers,
    private readonly anonymizer: UserAnonymizer,
    private readonly settings: DeletionWorkerSettings,
    private readonly scheduler: SchedulerRegistry,
    private readonly audit: DeletionAudit,
    private readonly coverage: UserDataCoverageCheck,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.enabled) return;
    this.scheduler.addInterval(
      DELETION_INTERVAL_NAME,
      setInterval(() => this.tick(), this.settings.intervalMs),
    );
  }

  /** Before, not on, shutdown: the DB and Redis are still open for the running job. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.scheduler.doesExist('interval', DELETION_INTERVAL_NAME)) {
      this.scheduler.deleteInterval(DELETION_INTERVAL_NAME);
    }
    await this.waitForTick();
  }

  /** Takes due jobs one by one; returns how many were taken. */
  async runDue(now = new Date()): Promise<number> {
    // A user must not end up `deleted` with data that no eraser removes.
    if (this.coverage.problems().length > 0) {
      // Fixed at startup, so one report is enough.
      if (!this.notReadyReported) this.audit.workerNotReady();
      this.notReadyReported = true;
      return 0;
    }
    const startedAt = Date.now();
    // `now` plus the time spent: a later job of the tick must not get an already aged lease.
    const clock = () => new Date(now.getTime() + Date.now() - startedAt);

    const exhausted = await this.jobs.failExhausted(now);
    if (exhausted > 0) this.audit.jobsExhausted(exhausted);

    let taken = 0;
    while (taken < MAX_JOBS_PER_TICK && !this.stopping) {
      const at = clock();
      const job = await this.jobs.claimNext(at, new Date(at.getTime() + this.settings.leaseMs));
      if (!job) break;
      taken += 1;
      this.audit.jobClaimed(job.attempts);
      await this.process(job, clock);
    }
    return taken;
  }

  private tick(): void {
    if (this.stopping) return;
    if (this.current) {
      this.reportHungTick();
      return;
    }
    this.tickStartedAt = Date.now();
    this.hungTickReported = false;
    this.current = this.runDue()
      // A timer must never throw: the next tick tries again.
      .then(
        () => undefined,
        (error: unknown) => this.audit.tickFailed(error),
      )
      .finally(() => {
        this.current = null;
      });
  }

  private reportHungTick(): void {
    const hung = Date.now() - this.tickStartedAt > this.settings.leaseMs;
    if (!hung || this.hungTickReported) return;
    this.hungTickReported = true;
    this.audit.tickHung();
  }

  /** Bounded: a hung query or file operation must not block shutdown forever. */
  private async waitForTick(): Promise<void> {
    if (!this.current) return;
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), SHUTDOWN_WAIT_MS);
    });
    const gaveUp = await Promise.race([this.current.then(() => false), timedOut]);
    clearTimeout(timer);
    if (gaveUp) this.audit.shutdownTimedOut();
  }

  /** Never throws: one bad job must not stop the others. */
  private async process(job: ClaimedDeletionJob, clock: () => Date): Promise<void> {
    let failure: AttemptFailure | null;
    try {
      failure = await this.attempt(job);
    } catch (error) {
      this.audit.jobError(error);
      failure = { code: 'unexpected_error', permanent: false };
    }
    if (!failure) return;
    try {
      await this.recordFailure(job, failure, clock());
    } catch (error) {
      this.audit.jobStatusNotSaved(error);
    }
  }

  /** Null = nothing to write: the deletion is done or the job belongs to someone else. */
  private async attempt(job: ClaimedDeletionJob): Promise<AttemptFailure | null> {
    for (const eraser of this.erasers.all()) {
      // Erasing cannot be undone: do not start it on a lease already taken over.
      if (!(await this.owns(job))) {
        this.audit.jobLeaseLost();
        return null;
      }
      const result = await eraser.eraseUserData(job.userId, job.id);
      if (result.status !== 'succeeded') {
        return { code: result.code, permanent: result.status === 'permanent_failure' };
      }
    }
    const outcome = await this.anonymizer.finalize(job.id, job.leaseUntil);
    if (outcome === 'photo_present') {
      return { code: 'photo_present', permanent: false };
    }
    if (outcome === 'lease_lost') {
      this.audit.jobLeaseLost();
    } else {
      this.audit.jobSucceeded(outcome);
    }
    return null;
  }

  private async owns(job: ClaimedDeletionJob): Promise<boolean> {
    const row = await this.jobs.findById(job.id);
    return (
      row?.status === DeletionJobStatus.Running &&
      row.leaseUntil?.getTime() === job.leaseUntil.getTime()
    );
  }

  private async recordFailure(
    job: ClaimedDeletionJob,
    { code, permanent }: AttemptFailure,
    now: Date,
  ): Promise<void> {
    const final = permanent || job.attempts >= MAX_ATTEMPTS;
    const owned = final
      ? await this.jobs.markFailed(job.id, job.leaseUntil, code)
      : await this.jobs.scheduleRetry(
          job.id,
          job.leaseUntil,
          code,
          new Date(now.getTime() + RETRY_DELAY_MS),
        );
    if (!owned) {
      this.audit.jobLeaseLost();
    } else if (final) {
      this.audit.jobFailed(code, job.attempts);
    } else {
      this.audit.jobRetryScheduled(code, job.attempts);
    }
  }
}
