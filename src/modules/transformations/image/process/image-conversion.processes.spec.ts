import { fork } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';
import sharp from 'sharp';

import { ConversionPoolBusyError } from '../../conversion-pool-busy.error';
import type { ImageTransformationsSettings } from '../image-transformations.settings';
import { ImageConversionProcesses } from './image-conversion.processes';
import type { ImageConversionJob } from './image-conversion.types';

const NEVER = new AbortController().signal;
const WORKER_FILE = join(__dirname, 'image-conversion.worker.ts');

/** Bodies of small workers that misbehave on purpose. */
const HANGS = `
  process.once('message', (job) => require('node:fs').writeFileSync(job.outputPath, String(process.pid)));
  setInterval(() => undefined, 1000);
  process.send('ready');`;
const DIES_AT_START = `process.exit(3);`;
const DIES_AT_WORK = `process.once('message', () => process.exit(4)); process.send('ready');`;
const WRITES_ENV = `
  process.once('message', (job) => {
    require('node:fs').writeFileSync(job.outputPath, JSON.stringify([process.env, process.execArgv]));
    process.send({ ok: true, size: 1, width: 1, height: 1 });
  });
  process.send('ready');`;

/** Real processes; the real worker file where the conversion itself matters. */
describe('ImageConversionProcesses', () => {
  let dir: string;
  let processes: ImageConversionProcesses;
  let error: jest.SpyInstance;
  let files = 0;

  // Real processes compile the worker with ts-node: seconds on a busy machine.
  jest.setTimeout(30_000);

  const create = (overrides: Partial<ImageTransformationsSettings> = {}) => {
    processes = new ImageConversionProcesses({
      processes: 1,
      queue: 1,
      workerFile: WORKER_FILE,
      ...overrides,
    } as ImageTransformationsSettings);
    return processes;
  };
  const workerOf = async (body: string): Promise<string> => {
    const path = join(dir, `${files++}.js`);
    await writeFile(path, body);
    return path;
  };
  const job = async (overrides: Partial<ImageConversionJob> = {}): Promise<ImageConversionJob> => {
    const name = String(files++);
    const inputPath = join(dir, `${name}.in`);
    await sharp({ create: { width: 30, height: 20, channels: 3, background: '#3a7' } })
      .png()
      .toFile(inputPath);
    return {
      source: 'png',
      target: 'jpeg',
      inputPath,
      outputPath: join(dir, `${name}.out`),
      quality: 85,
      background: '#ffffff',
      maxOutputBytes: 50 * 1024 * 1024,
      ...overrides,
    };
  };
  /** The pid that a hanging worker writes when it has got its job. */
  const startedPid = async (
    { outputPath }: ImageConversionJob,
    running: Promise<unknown>,
  ): Promise<number> => {
    let ended = false;
    const onEnd = () => (ended = true);
    void running.then(onEnd, onEnd);
    while (!ended) {
      const pid = Number(await readFile(outputPath, 'utf8').catch(() => ''));
      if (pid > 0) return pid;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('the conversion ended before its process got the job');
  };
  const isAlive = (pid: number): boolean => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'processes-'));
  });

  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(async () => {
    await processes?.onApplicationShutdown();
    jest.restoreAllMocks();
  });

  afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('converts a file in a process', async () => {
    const task = await job();

    const result = await create().run(task, NEVER);

    const output = await readFile(task.outputPath);
    expect(result).toEqual({ ok: true, size: output.length, width: 30, height: 20 });
    expect(await sharp(output).metadata()).toMatchObject({ format: 'jpeg', width: 30, height: 20 });
  });

  it('an image error comes back as its code, without an output file or a log line', async () => {
    const task = await job({ source: 'jpeg', target: 'png' });

    expect(await create().run(task, NEVER)).toEqual({ ok: false, code: 'content_mismatch' });
    await expect(access(task.outputPath)).rejects.toThrow();
    expect(error).not.toHaveBeenCalled();
  });

  it('a result of exactly the limit passes, one byte more → result_too_large, no file', async () => {
    create();
    const probe = await processes.run(await job(), NEVER);
    if (!probe.ok) throw new Error(probe.code);

    const exact = await job({ maxOutputBytes: probe.size });
    const over = await job({ maxOutputBytes: probe.size - 1 });

    expect(await processes.run(exact, NEVER)).toMatchObject({ ok: true, size: probe.size });
    expect(await processes.run(over, NEVER)).toEqual({ ok: false, code: 'result_too_large' });
    await expect(access(over.outputPath)).rejects.toThrow();
  });

  it('an unreadable temporary file → temp_area_unavailable; the log has no path', async () => {
    const task = await job({ inputPath: join(dir, 'SECRET-missing') });

    expect(await create().run(task, NEVER)).toMatchObject({
      ok: false,
      code: 'temp_area_unavailable',
    });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ errorName: 'ENOENT' }));
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET');
  });

  it('an unexpected failure → internal_error, the log has no message', async () => {
    const task = await job({ background: 'SECRET' });

    expect(await create().run(task, NEVER)).toMatchObject({ ok: false, code: 'internal_error' });
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET');
  });

  it('timeout at work: the process is gone before the answer, the next task passes', async () => {
    create({ workerFile: await workerOf(HANGS), queue: 0 });
    const abort = new AbortController();
    const task = await job();
    const running = processes.run(task, abort.signal);
    const pid = await startedPid(task, running);
    expect(isAlive(pid)).toBe(true);

    abort.abort();

    expect(await running).toEqual({ ok: false, code: 'timeout' });
    expect(isAlive(pid)).toBe(false);
    // The place is free again: with queue 0 a taken one would refuse.
    const nextAbort = new AbortController();
    const nextTask = await job();
    const next = processes.run(nextTask, nextAbort.signal);
    await startedPid(nextTask, next);
    nextAbort.abort();
    await next;
  });

  it('full: one runs, one waits, the third is refused; the waiting one may be cancelled', async () => {
    create({ workerFile: await workerOf(HANGS) });
    const [runningAbort, waitingAbort] = [new AbortController(), new AbortController()];
    const [runningTask, waitingTask] = [await job(), await job()];
    const running = processes.run(runningTask, runningAbort.signal);
    const waiting = processes.run(waitingTask, waitingAbort.signal);

    await expect(processes.run(await job(), NEVER)).rejects.toBeInstanceOf(ConversionPoolBusyError);

    waitingAbort.abort();
    expect(await waiting).toEqual({ ok: false, code: 'timeout' });
    await expect(access(waitingTask.outputPath)).rejects.toThrow();
    await startedPid(runningTask, running);
    runningAbort.abort();
    await running;
  });

  it.each([
    ['at start', DIES_AT_START, 'converter_unavailable', 'exit 3'],
    // Course 4.2.2 §1.4 has no 500: a library that crashed is unavailable.
    ['at work', DIES_AT_WORK, 'converter_unavailable', 'exit 4'],
  ])('the process dies %s', async (_case, body, code, errorName) => {
    create({ workerFile: await workerOf(body), queue: 0 });

    expect(await processes.run(await job(), NEVER)).toMatchObject({ ok: false, code });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'transformation_worker_failed', errorName }),
    );
    // Its place is free again.
    expect(await processes.run(await job(), NEVER)).toMatchObject({ ok: false, code });
  });

  it('leaves no abort listener behind after the result', async () => {
    // Restored by `restoreAllMocks` after each test.
    const added = jest.spyOn(AbortSignal.prototype, 'addEventListener');
    const removed = jest.spyOn(AbortSignal.prototype, 'removeEventListener');
    const count = (spy: jest.SpyInstance) =>
      spy.mock.calls.filter(([type]) => type === 'abort').length;
    create();

    await processes.run(await job(), NEVER);

    expect(count(added)).toBeGreaterThan(0);
    expect(count(removed)).toBe(count(added));
  });

  it('the process gets no secret from the environment and no flags of the parent', async () => {
    process.env.TEST_IMAGE_SECRET = 'SECRET';
    try {
      const task = await job();
      await create({ workerFile: await workerOf(WRITES_ENV) }).run(task, NEVER);

      const [env, execArgv] = JSON.parse(await readFile(task.outputPath, 'utf8')) as [
        Record<string, string>,
        string[],
      ];
      expect(env).not.toHaveProperty('TEST_IMAGE_SECRET');
      expect(execArgv).toEqual([]);
    } finally {
      delete process.env.TEST_IMAGE_SECRET;
    }
  });

  it('shutdown kills the running process and starts none for the waiting task', async () => {
    create({ workerFile: await workerOf(HANGS) });
    const [task, waitingTask] = [await job(), await job()];
    const running = processes.run(task, NEVER);
    const waiting = processes.run(waitingTask, NEVER);
    const pid = await startedPid(task, running);

    await processes.onApplicationShutdown();

    expect(isAlive(pid)).toBe(false);
    const stopped = { ok: false, code: 'converter_unavailable' };
    expect(await Promise.all([running, waiting])).toEqual([stopped, stopped]);
    await expect(access(waitingTask.outputPath)).rejects.toThrow();
  });

  it('the worker kills itself when its parent is gone', async () => {
    const child = fork(WORKER_FILE, {
      execArgv: ['-r', 'ts-node/register/transpile-only'],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    expect(await once(child, 'message')).toContain('ready');
    const exit = once(child, 'exit');

    child.disconnect();

    // Killed, not ended normally (0): a normal exit would wait for the native work.
    const [code] = (await exit) as [number | null];
    expect(code).not.toBe(0);
  });
});
