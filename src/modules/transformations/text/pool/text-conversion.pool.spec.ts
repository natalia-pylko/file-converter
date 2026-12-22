import type { EventEmitter } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';

import type { TextTransformationsSettings } from '../text-transformations.settings';
import { ConversionPoolBusyError } from '../../conversion-pool-busy.error';
import { TextConversionPool } from './text-conversion.pool';
import type { TextConversionJob } from './text-conversion.types';

const NEVER = new AbortController().signal;
/** Several seconds and several hundred megabytes for a thread: 1.7 million rows of three columns. */
const HEAVY_CSV = `a,b,c\n${'v,v,v\n'.repeat(1_700_000)}`;

/** The real worker file in a real thread. */
describe('TextConversionPool', () => {
  let dir: string;
  let pool: TextConversionPool;
  let error: jest.SpyInstance;
  let files = 0;

  // Real threads compile the worker with ts-node: seconds on a busy machine.
  jest.setTimeout(30_000);

  const createPool = (overrides: Partial<TextTransformationsSettings> = {}) =>
    new TextConversionPool({
      poolThreads: 1,
      poolQueue: 1,
      workerMemoryMb: 1024,
      ...overrides,
    } as TextTransformationsSettings);

  const job = async (
    text: string,
    overrides: Partial<TextConversionJob> = {},
  ): Promise<TextConversionJob> => {
    const name = String(files++);
    const inputPath = join(dir, `${name}.in`);
    await writeFile(inputPath, text);
    return {
      source: 'csv',
      target: 'json',
      inputPath,
      outputPath: join(dir, `${name}.out`),
      maxOutputBytes: 50 * 1024 * 1024,
      ...overrides,
    };
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pool-'));
  });

  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(async () => {
    await pool?.onApplicationShutdown();
    jest.restoreAllMocks();
  });

  afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('converts a file in a thread', async () => {
    pool = createPool();
    const task = await job('name\nАнна\n');

    const result = await pool.run(task, NEVER);

    const output = await readFile(task.outputPath);
    expect(output.toString()).toBe('[{"name":"Анна"}]');
    expect(result).toEqual({ ok: true, size: output.length });
  });

  it('a document error comes back as its code, without an output file', async () => {
    pool = createPool();
    const task = await job('a\n"SECRET');

    await expect(pool.run(task, NEVER)).resolves.toEqual({ ok: false, code: 'invalid_syntax' });
    expect(await readdir(dir)).not.toContain(task.outputPath.slice(dir.length + 1));
    expect(error).not.toHaveBeenCalled();
  });

  it('an unreadable temporary file → temp_area_unavailable; the log has no path', async () => {
    pool = createPool();
    const task = await job('a\n1', { inputPath: join(dir, 'SECRET-missing') });

    await expect(pool.run(task, NEVER)).resolves.toMatchObject({
      ok: false,
      code: 'temp_area_unavailable',
    });
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET');
  });

  it('an unexpected failure → internal_error and a log line with the class only', async () => {
    pool = createPool();
    const task = await job('SECRET\n1', { source: 'unknown' as 'csv' });

    await expect(pool.run(task, NEVER)).resolves.toMatchObject({
      ok: false,
      code: 'internal_error',
    });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'transformation_worker_failed', errorName: 'TypeError' }),
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET');
  });

  it('timeout: the thread is stopped, the main one stayed free, the next task passes', async () => {
    pool = createPool();
    const heavy = await job(HEAVY_CSV);
    const small = await job('a\n1');
    // The thread is up: what is stopped below is the conversion, not the loading of the worker.
    await pool.run(small, NEVER);
    const abort = new AbortController();
    let ticks = 0;
    // Aborts after 20 turns of the event loop: with the work on this thread they would never come.
    const ticking = setInterval(() => {
      ticks += 1;
      if (ticks === 20) abort.abort();
    }, 10);
    try {
      await expect(pool.run(heavy, abort.signal)).resolves.toEqual({ ok: false, code: 'timeout' });
    } finally {
      clearInterval(ticking);
    }

    expect(ticks).toBe(20);
    await expect(pool.run(small, NEVER)).resolves.toMatchObject({ ok: true });
  });

  it('full: one running, one waiting, the third is refused; a finished one frees its place', async () => {
    pool = createPool();
    const heavy = await job(HEAVY_CSV);
    const small = await job('a\n1');
    const abort = new AbortController();
    const running = pool.run(heavy, abort.signal);
    const waiting = pool.run(small, NEVER);

    await expect(pool.run(small, NEVER)).rejects.toBeInstanceOf(ConversionPoolBusyError);

    abort.abort();
    await expect(running).resolves.toEqual({ ok: false, code: 'timeout' });
    await expect(waiting).resolves.toMatchObject({ ok: true });
    await expect(pool.run(small, NEVER)).resolves.toMatchObject({ ok: true });
  });

  it('the timeout also covers the time in the queue', async () => {
    pool = createPool();
    const heavyAbort = new AbortController();
    const running = pool.run(await job(HEAVY_CSV), heavyAbort.signal);
    const waitingAbort = new AbortController();
    const waiting = pool.run(await job('a\n1'), waitingAbort.signal);

    waitingAbort.abort();

    await expect(waiting).resolves.toEqual({ ok: false, code: 'timeout' });
    heavyAbort.abort();
    await running;
  });

  it('out of memory → document_too_complex; the process and the waiting task live', async () => {
    pool = createPool({ workerMemoryMb: 256 });

    const heavy = await job(HEAVY_CSV);
    const small = await job('a\n1');
    const dying = pool.run(heavy, NEVER);
    // Waits in the queue while the only thread dies.
    const waiting = pool.run(small, NEVER);

    await expect(dying).resolves.toEqual({ ok: false, code: 'document_too_complex' });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ errorName: 'ERR_WORKER_OUT_OF_MEMORY' }),
    );
    await expect(waiting).resolves.toMatchObject({ ok: true });
    await expect(pool.run(small, NEVER)).resolves.toMatchObject({ ok: true });
  });

  it('a thread that dies without a task is only logged; unhandled, it would end the process', async () => {
    pool = createPool();
    await pool.run(await job('a\n1'), NEVER);
    const { pool: threads } = pool as unknown as { pool: EventEmitter };

    expect(() => threads.emit('error', new RangeError('SECRET'))).not.toThrow();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ errorName: 'RangeError' }));
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET');
  });
});
