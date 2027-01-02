import { Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { BackgroundTasks } from './background-tasks';
import type { BackgroundTask } from './background-tasks.types';

describe('BackgroundTasks', () => {
  let scheduler: SchedulerRegistry;
  let tasks: BackgroundTasks;
  let logged: unknown[];
  let finishers: (() => void)[];

  const events = () => JSON.stringify(logged);
  const count = (event: string) => events().split(`"${event}"`).length - 1;
  type Run = jest.Mock<Promise<unknown>, [AbortSignal]>;
  type Overrides = Partial<Pick<BackgroundTask, 'name' | 'intervalMs' | 'firstRunDelayMs'>> & {
    run?: Run;
  };
  const task = (overrides: Overrides = {}) => ({
    name: 'job',
    intervalMs: 1000,
    hungAfterMs: 5000,
    run: jest.fn<Promise<unknown>, [AbortSignal]>().mockResolvedValue(undefined),
    onError: jest.fn<void, [unknown]>(),
    ...overrides,
  });
  /** A run that lasts until `finishAll` is called. */
  const slowRun = () =>
    jest.fn<Promise<unknown>, [AbortSignal]>(
      () => new Promise<void>((resolve) => finishers.push(resolve)),
    );
  const finishAll = () => finishers.splice(0).forEach((finish) => finish());
  const shutdown = () => {
    const state = { done: false };
    void tasks.beforeApplicationShutdown().then(() => {
      state.done = true;
    });
    return state;
  };

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.useFakeTimers();
    logged = [];
    finishers = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      });
    }
    scheduler = new SchedulerRegistry();
    tasks = new BackgroundTasks(scheduler);
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('runs on the interval, registered under the task name', async () => {
    const job = task();
    tasks.start(job);

    await jest.advanceTimersByTimeAsync(999);
    expect(job.run).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(2001);

    expect(job.run).toHaveBeenCalledTimes(3);
    expect(scheduler.getIntervals()).toEqual(['job']);
  });

  it('runs once after the first run delay, then on the interval', async () => {
    const job = task({ intervalMs: 60_000, firstRunDelayMs: 100 });
    tasks.start(job);

    await jest.advanceTimersByTimeAsync(100);
    expect(job.run).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(59_900);

    expect(job.run).toHaveBeenCalledTimes(2);
  });

  it('runs of one task never overlap', async () => {
    const job = task({ run: slowRun() });
    tasks.start(job);

    await jest.advanceTimersByTimeAsync(4000);
    expect(job.run).toHaveBeenCalledTimes(1);
    finishAll();
    await jest.advanceTimersByTimeAsync(1000);

    expect(job.run).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('db down'))],
    [
      'throws before returning a promise',
      () => {
        throw new Error('db down');
      },
    ],
  ])('a run that %s: onError gets it and the next tick runs', async (_case, failing) => {
    const job = task();
    job.run.mockImplementationOnce(failing);
    tasks.start(job);

    await jest.advanceTimersByTimeAsync(2000);

    expect(job.onError.mock.calls).toEqual([[new Error('db down')]]);
    expect(job.run).toHaveBeenCalledTimes(2);
  });

  it('a throwing onError does not stop the next tick', async () => {
    const job = task();
    job.run.mockRejectedValueOnce(new Error('db down'));
    job.onError.mockImplementation(() => {
      throw new TypeError('secret text');
    });
    tasks.start(job);

    await jest.advanceTimersByTimeAsync(2000);

    expect(job.run).toHaveBeenCalledTimes(2);
    expect(count('background_task_error_handler_failed')).toBe(1);
    expect(events()).not.toContain('secret text');
  });

  it('a hung run is logged once per run, with the task name', async () => {
    const job = task({ run: slowRun() });
    tasks.start(job);

    // The run starts at 1 s and may take 5 s.
    await jest.advanceTimersByTimeAsync(5999);
    expect(count('background_task_hung')).toBe(0);
    await jest.advanceTimersByTimeAsync(20_000);
    expect(count('background_task_hung')).toBe(1);
    expect(events()).toContain('"task":"job"');

    finishAll();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(count('background_task_hung')).toBe(2);
  });

  it('a run that ends in time is not reported as hung', async () => {
    tasks.start(task());

    await jest.advanceTimersByTimeAsync(20_000);

    expect(count('background_task_hung')).toBe(0);
  });

  it('shutdown aborts the signal, waits for the run and leaves no timers', async () => {
    const job = task({ run: slowRun() });
    tasks.start(job);
    await jest.advanceTimersByTimeAsync(1000);
    const signal = job.run.mock.calls[0]?.[0];
    expect(signal?.aborted).toBe(false);

    const state = shutdown();
    await jest.advanceTimersByTimeAsync(5000);
    expect(signal?.aborted).toBe(true);
    expect(state.done).toBe(false);
    finishAll();
    await jest.advanceTimersByTimeAsync(0);

    expect(state.done).toBe(true);
    expect(count('background_tasks_shutdown_timeout')).toBe(0);
    expect(scheduler.getIntervals()).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('two hung tasks are waited for together: 8 s, not 16, both named', async () => {
    tasks.start(task({ name: 'first', run: slowRun() }));
    tasks.start(task({ name: 'second', run: slowRun() }));
    tasks.start(task({ name: 'quick' }));
    await jest.advanceTimersByTimeAsync(1000);

    const state = shutdown();
    await jest.advanceTimersByTimeAsync(7999);
    expect(state.done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);

    expect(state.done).toBe(true);
    expect(count('background_tasks_shutdown_timeout')).toBe(1);
    expect(events()).toContain('"tasks":["first","second"]');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shutdown before the first run: nothing runs, no timers remain', async () => {
    const job = task({ firstRunDelayMs: 100 });
    tasks.start(job);
    expect(scheduler.getTimeouts()).toHaveLength(1);

    const state = shutdown();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(state.done).toBe(true);
    expect(job.run).not.toHaveBeenCalled();
    expect(scheduler.getTimeouts()).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a task started after shutdown does not run', async () => {
    await tasks.beforeApplicationShutdown();
    const job = task({ firstRunDelayMs: 100 });

    tasks.start(job);
    await jest.advanceTimersByTimeAsync(5000);

    expect(job.run).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a duplicate task name throws and starts no timer', () => {
    tasks.start(task({ name: 'job' }));

    expect(() => tasks.start(task({ name: 'job', firstRunDelayMs: 100 }))).toThrow(/job/);
    expect(jest.getTimerCount()).toBe(1);
  });
});
