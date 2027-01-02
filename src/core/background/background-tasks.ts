import { BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { errorFieldsOf } from '@/core/logging/error-fields';

import { SHUTDOWN_WAIT_MS } from './background-tasks.constants';
import type { BackgroundTask } from './background-tasks.types';

/** Timers of all background work: no overlap per task, one shared shutdown deadline. */
@Injectable()
export class BackgroundTasks implements BeforeApplicationShutdown {
  private readonly logger = new Logger('BackgroundTasks');
  private readonly shutdown = new AbortController();
  private readonly running = new Map<string, Promise<void>>();
  private readonly hungTimers = new Set<NodeJS.Timeout>();
  private readonly intervals: string[] = [];
  private readonly timeouts: string[] = [];

  constructor(private readonly scheduler: SchedulerRegistry) {}

  start(task: BackgroundTask): void {
    if (this.shutdown.signal.aborted) return;
    // Checked before any timer exists: a rejected name must not leave one running unregistered.
    if (this.intervals.includes(task.name)) {
      throw new Error(`Background task "${task.name}" is already started`);
    }
    const tick = () => this.tick(task);
    this.scheduler.addInterval(task.name, setInterval(tick, task.intervalMs));
    this.intervals.push(task.name);
    if (task.firstRunDelayMs === undefined) return;
    const firstRun = `${task.name}-first-run`;
    this.scheduler.addTimeout(firstRun, setTimeout(tick, task.firstRunDelayMs));
    this.timeouts.push(firstRun);
  }

  /** Before, not on, shutdown: the DB and Redis are still open for the running work. */
  async beforeApplicationShutdown(): Promise<void> {
    this.removeTimers();
    this.shutdown.abort();
    if (this.running.size === 0) return;
    // Bounded: a run that ignores the signal must not block shutdown forever.
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SHUTDOWN_WAIT_MS);
    });
    await Promise.race([Promise.all(this.running.values()), deadline]);
    clearTimeout(timer);
    if (this.running.size === 0) return;
    this.logger.warn({
      message: 'Shutdown does not wait for background tasks any longer',
      event: 'background_tasks_shutdown_timeout',
      tasks: [...this.running.keys()],
      result: 'timeout',
    });
  }

  private tick(task: BackgroundTask): void {
    if (this.shutdown.signal.aborted || this.running.has(task.name)) return;
    const hung = setTimeout(() => this.reportHung(task.name), task.hungAfterMs);
    this.hungTimers.add(hung);
    const run = this.execute(task).finally(() => {
      clearTimeout(hung);
      this.hungTimers.delete(hung);
      this.running.delete(task.name);
    });
    this.running.set(task.name, run);
  }

  /** Never rejects: nobody awaits a tick. */
  private async execute(task: BackgroundTask): Promise<void> {
    try {
      await task.run(this.shutdown.signal);
    } catch (error) {
      try {
        task.onError(error);
      } catch (handlerError) {
        this.logger.error({
          message: 'Background task error handler failed',
          event: 'background_task_error_handler_failed',
          task: task.name,
          ...errorFieldsOf(handlerError),
        });
      }
    }
  }

  private reportHung(name: string): void {
    this.logger.error({
      message: 'Background task runs too long, later ticks are skipped',
      event: 'background_task_hung',
      task: name,
      result: 'hung',
    });
  }

  private removeTimers(): void {
    // ScheduleModule clears the registry on shutdown too, in no promised order.
    for (const name of this.intervals.splice(0)) {
      if (this.scheduler.doesExist('interval', name)) this.scheduler.deleteInterval(name);
    }
    for (const name of this.timeouts.splice(0)) {
      if (this.scheduler.doesExist('timeout', name)) this.scheduler.deleteTimeout(name);
    }
    for (const timer of this.hungTimers) clearTimeout(timer);
    this.hungTimers.clear();
  }
}
