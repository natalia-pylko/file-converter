import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';

import { HttpException, Logger } from '@nestjs/common';
import { SpanStatusCode } from '@opentelemetry/api';

import type { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';

import { ConversionPoolBusyError } from './conversion-pool-busy.error';
import { ConverterRegistry } from './converter.registry';
import type { ConversionErrorCode, ConversionTask, Converter } from './converter.types';
import { useInMemoryTracing } from '../../../test/support/in-memory-tracing';
import { TempAreaUnavailableError } from './temp/temp-area-unavailable.error';
import type { ResultStaging } from './storage/result-staging';
import { ResultStorageUnavailableError } from './storage/result-storage-unavailable.error';
import { TempFiles } from './temp/temp-files';
import { TransformationType } from './transformation-type.enum';
import { TransformationRunner } from './transformation.runner';
import { TransformationsAudit } from './transformations.audit';
import { TransformationsMetrics } from './transformations.metrics';
import type { TransformationsRepository } from './transformations.repository';
import type { TransformationsSettings } from './transformations.settings';
import type { NewTransformation, ReceivedInput } from './transformations.types';
import { UserConversionLimiter } from './user-conversion.limiter';

// The real functions; `open` also remembers the handles it gave out.
jest.mock('node:fs/promises', () => {
  const actual = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
  return { ...actual, open: jest.fn(actual.open) };
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('TransformationRunner', () => {
  let tempDir: string;
  let rows: NewTransformation[];
  let record: jest.Mock<Promise<boolean>, [NewTransformation]>;
  let convert: jest.Mock<ReturnType<Converter['convert']>, [ConversionTask]>;
  let runner: TransformationRunner;
  let settings: { -readonly [K in keyof TransformationsSettings]: TransformationsSettings[K] };
  let log: jest.SpyInstance;
  let errorLog: jest.SpyInstance;
  /** The staging area: key → the bytes copied into it. */
  let staged: Map<string, string>;
  let put: jest.Mock<Promise<void>, [string, string]>;
  const input: ReceivedInput = { source: 'a', target: 'b', inputSize: 5, save: false };

  const receive = async (inputPath: string): Promise<ReceivedInput> => {
    await writeFile(inputPath, 'input');
    return input;
  };
  const run = (receiver = receive, userId = 'user-1') =>
    runner.run(userId, TransformationType.File, receiver);
  /** A conversion that holds its slot inside `receive` until `finish` is called. */
  const hold = () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const running = run(async (path) => {
      await gate;
      return receive(path);
    });
    return { running, finish };
  };
  const codeOf = async (running: Promise<unknown>): Promise<unknown> => {
    const error: unknown = await running.catch((caught: unknown) => caught);
    if (!(error instanceof HttpException)) throw new Error(`not an HTTP error: ${String(error)}`);
    const body = error.getResponse() as { code?: string };
    return body.code ?? error.getStatus();
  };
  const leftFiles = () => readdir(tempDir);

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'runner-'));
    // The audit has its own spec.
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    staged = new Map();
    put = jest.fn(async (key, fromPath) => {
      staged.set(key, await readFile(fromPath, 'utf8'));
    });
    rows = [];
    jest.mocked(open).mockClear();
    record = jest.fn((row) => {
      rows.push(row);
      return Promise.resolve(true);
    });
    convert = jest.fn(async ({ outputPath }) => {
      await writeFile(outputPath, 'result');
      return { ok: true as const, contentType: 'text/b', extension: 'b', size: 6 };
    });
    const registry = new ConverterRegistry();
    registry.register({
      type: TransformationType.File,
      source: 'a',
      target: 'b',
      convert: (task) => convert(task),
    });
    settings = {
      tempDir,
      timeoutMs: 30_000,
      maxConcurrentPerUser: 2,
    } as TransformationsSettings;
    runner = new TransformationRunner(
      registry,
      new TempFiles(settings),
      { record } as unknown as TransformationsRepository,
      settings,
      new TransformationsAudit(new TransformationsMetrics()),
      new UserConversionLimiter(settings),
      {
        put,
        remove: (key: string) => {
          staged.delete(key);
          return Promise.resolve();
        },
      } as unknown as ResultStaging,
      new DatabaseOutageCheck({
        get: (key: string) => (key === 'POSTGRES_HOST' ? 'db' : 5432),
      } as unknown as ConfigService),
    );
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(tempDir, { recursive: true, force: true });
  });

  it('success: the whole result, a history row, no files after the stream is read', async () => {
    const finished = await run();

    expect(finished).toMatchObject({ contentType: 'text/b', extension: 'b', size: 6 });
    expect(finished.id).toMatch(UUID);
    expect(rows).toEqual([
      {
        id: finished.id,
        userId: 'user-1',
        type: 'file',
        sourceFormat: 'a',
        targetFormat: 'b',
        inputSize: 5,
        startedAt: expect.any(Date) as Date,
        completedAt: expect.any(Date) as Date,
        durationMs: expect.any(Number) as number,
        result: { outputSize: 6 },
        storage: { status: 'not_requested' },
      },
    ]);
    const [{ startedAt, completedAt, durationMs }] = rows;
    expect(completedAt.getTime() - startedAt.getTime()).toBe(durationMs);
    expect(Number.isInteger(durationMs)).toBe(true);

    expect((await buffer(finished.stream)).toString()).toBe('result');
    await until(async () => (await leftFiles()).length === 0);
  });

  it('a result that is never read to the end is removed when its stream is destroyed', async () => {
    const { stream } = await run();

    stream.destroy();

    await until(async () => (await leftFiles()).length === 0);
  });

  it.each<[ConversionErrorCode, number, string | undefined]>([
    ['invalid_encoding', 400, 'invalid_encoding'],
    ['invalid_syntax', 400, 'invalid_syntax'],
    ['unsupported_structure', 400, 'unsupported_structure'],
    ['binary_content', 415, 'binary_content'],
    ['result_too_large', 413, 'result_too_large'],
    ['document_too_complex', 413, 'document_too_complex'],
    ['corrupted_image', 400, 'corrupted_image'],
    ['animated_image', 400, 'animated_image'],
    ['unsupported_dimensions', 400, 'unsupported_dimensions'],
    ['content_mismatch', 415, 'content_mismatch'],
    ['converter_unavailable', 503, 'converter_unavailable'],
    ['timeout', 504, 'conversion_timeout'],
    ['temp_area_unavailable', 503, 'temp_area_unavailable'],
    ['internal_error', 500, undefined],
  ])(
    'failure %s: an error row, the client gets %s %s, no files left',
    async (code, status, expected) => {
      convert.mockResolvedValue({ ok: false, code });

      const error: unknown = await run().catch((caught: unknown) => caught);
      if (!(error instanceof HttpException)) throw new Error(`not an HTTP error: ${String(error)}`);
      expect(error.getStatus()).toBe(status);
      expect(error.getResponse()).toMatchObject({
        statusCode: status,
        ...(expected && { code: expected }),
      });

      expect(rows).toEqual([expect.objectContaining({ result: { errorCode: code } })]);
      expect(await leftFiles()).toEqual([]);
    },
  );

  it('the options of the request reach the converter', async () => {
    const options = { quality: 40, background: '#000000' };

    (await run(async (path) => ({ ...(await receive(path)), options }))).stream.destroy();

    expect(convert.mock.calls[0][0].options).toEqual(options);
  });

  it('the dimensions of an image are logged', async () => {
    convert.mockImplementation(async ({ outputPath }) => {
      await writeFile(outputPath, 'result');
      return { ok: true, contentType: 'image/b', extension: 'b', size: 6, width: 20, height: 10 };
    });

    (await run()).stream.destroy();

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ outputSize: 6, width: 20, height: 10 }),
    );
  });

  it('no dimensions in the log of another kind of file', async () => {
    (await run()).stream.destroy();

    const [entry] = log.mock.calls[0] as [object];
    expect(entry).not.toHaveProperty('width');
    expect(entry).not.toHaveProperty('height');
  });

  it('the converter gets a signal that fires after the timeout', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');

    (await run()).stream.destroy();

    expect(timeout).toHaveBeenCalledWith(30_000);
    expect(convert.mock.calls[0][0].signal).toBe(timeout.mock.results[0].value);
  });

  it('the history is unavailable → 503 instead of the result, no files or open handles left', async () => {
    record.mockRejectedValue(Object.assign(new Error('db down'), { code: '57P01' }));

    const error: unknown = await run().catch((caught: unknown) => caught);

    // `code` goes to the error log, not to the client.
    expect(error).toMatchObject({ code: '57P01', response: { code: 'history_unavailable' } });
    expect(await openedDescriptors()).toEqual([-1]);
    expect(await leftFiles()).toEqual([]);
  });

  it.each([
    ['a success', true],
    ['a failure', false],
  ])('the user is not active any more → 401 after %s, no files left', async (_case, ok) => {
    if (!ok) convert.mockResolvedValue({ ok: false, code: 'invalid_syntax' });
    record.mockResolvedValue(false);

    expect(await codeOf(run())).toBe('invalid_session');
    expect(await openedDescriptors()).toEqual(ok ? [-1] : []);
    expect(await leftFiles()).toEqual([]);
  });

  it('an unregistered pair → 415, no row, no files left', async () => {
    const receiveOther = async (path: string) => ({ ...(await receive(path)), target: 'c' });

    expect(await codeOf(run(receiveOther))).toBe('format_unsupported');
    expect(rows).toEqual([]);
    expect(convert).not.toHaveBeenCalled();
    expect(await leftFiles()).toEqual([]);
  });

  it('the pool is full → 503 conversion_busy, no row, no files left', async () => {
    convert.mockRejectedValue(new ConversionPoolBusyError());

    expect(await codeOf(run())).toBe('conversion_busy');
    expect(rows).toEqual([]);
    expect(await leftFiles()).toEqual([]);
  });

  it('a rejected upload passes through, no row, no files left', async () => {
    const failure = new HttpException('no', 418);
    let path = '';
    const failing = async (inputPath: string) => {
      path = inputPath;
      await receive(inputPath);
      throw failure;
    };

    await expect(run(failing)).rejects.toBe(failure);
    expect(path).not.toBe('');
    expect(existsSync(path)).toBe(false);
    expect(rows).toEqual([]);
  });

  it('the disk refuses the upload → 503 temp_area_unavailable', async () => {
    const failing = () => Promise.reject(new TempAreaUnavailableError('ENOSPC'));

    await expect(run(failing)).rejects.toMatchObject({
      code: 'ENOSPC',
      response: { code: 'temp_area_unavailable' },
    });
  });

  it('the result file has disappeared → 503, not a broken answer', async () => {
    convert.mockResolvedValue({ ok: true, contentType: 'text/b', extension: 'b', size: 6 });

    expect(await codeOf(run())).toBe('temp_area_unavailable');
  });

  describe('save', () => {
    const saving = async (path: string) => ({ ...(await receive(path)), save: true });

    it('save=false: nothing is staged, the row and the answer say not_requested', async () => {
      const finished = await run();
      finished.stream.destroy();

      expect(put).not.toHaveBeenCalled();
      expect(rows[0].storage).toEqual({ status: 'not_requested' });
      expect(finished.saveStatus).toBe('not_requested');
    });

    it('save=true: the result is staged under a random key, the row is pending with it', async () => {
      const finished = await run(saving);
      finished.stream.destroy();

      expect(finished.saveStatus).toBe('pending');
      const [[key, value]] = [...staged];
      expect(key).toMatch(UUID);
      expect(key).not.toBe(finished.id);
      expect(value).toBe('result');
      expect(rows[0].storage).toEqual({ status: 'pending', key });
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ saveStatus: 'pending' }));
    });

    it('the copy fails → the result all the same, the row is error, no key in the log', async () => {
      put.mockRejectedValue(new ResultStorageUnavailableError('ENOSPC'));

      const finished = await run(saving);

      expect((await buffer(finished.stream)).toString()).toBe('result');
      expect(finished.saveStatus).toBe('error');
      expect(rows[0].storage).toEqual({ status: 'error', code: 'staging_failed' });
      expect(errorLog).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'transformation_save_failed', errorCode: 'ENOSPC' }),
      );
      const [[key]] = put.mock.calls;
      expect(JSON.stringify([log.mock.calls, errorLog.mock.calls])).not.toContain(key);
    });

    const sqlError = () => Object.assign(new Error('column does not exist'), { code: '42703' });

    it.each<[string, () => void, string]>([
      [
        'fails with an SQL error',
        () => record.mockRejectedValue(sqlError()),
        'history_unavailable',
      ],
      ['is refused for the user', () => record.mockResolvedValue(false), 'invalid_session'],
    ])('the history row %s → the staged copy is removed', async (_case, fail, code) => {
      fail();

      expect(await codeOf(run(saving))).toBe(code);

      expect(put).toHaveBeenCalledTimes(1);
      expect(staged.size).toBe(0);
      expect(await openedDescriptors()).toEqual([-1]);
    });

    it('the answer of the INSERT is lost → 503, the staged copy stays (the row may exist)', async () => {
      record.mockRejectedValue(
        Object.assign(new Error('Connection terminated'), { code: '57P01' }),
      );

      expect(await codeOf(run(saving))).toBe('history_unavailable');

      expect(staged.size).toBe(1);
      expect(await openedDescriptors()).toEqual([-1]);
      expect(await leftFiles()).toEqual([]);
    });

    it('a failed conversion with save=true: nothing is staged, not_requested', async () => {
      convert.mockResolvedValue({ ok: false, code: 'invalid_syntax' });

      expect(await codeOf(run(saving))).toBe('invalid_syntax');
      expect(put).not.toHaveBeenCalled();
      expect(rows[0].storage).toEqual({ status: 'not_requested' });
    });
  });

  describe('trace', () => {
    const tracing = useInMemoryTracing();

    it('one attempt is one finished span with its type', async () => {
      await buffer((await run()).stream);

      const spans = tracing.exporter.getFinishedSpans();
      expect(spans.map((span) => span.name)).toEqual(['transformation.run']);
      expect(spans[0].attributes).toMatchObject({ 'transformation.type': 'file' });
      expect(spans[0].status.code).not.toBe(SpanStatusCode.ERROR);
    });

    it('a rejected attempt (4xx) is not a span error, the client gets the same error', async () => {
      const receiveOther = async (path: string) => ({ ...(await receive(path)), target: 'c' });

      expect(await codeOf(run(receiveOther))).toBe('format_unsupported');
      const [span] = tracing.exporter.getFinishedSpans();
      expect(span.status.code).not.toBe(SpanStatusCode.ERROR);
      expect(span.attributes).toMatchObject({ 'transformation.outcome': 'rejected' });
    });
  });

  describe('the per-user limit', () => {
    const LIMIT = { status: 429, response: { code: 'conversion_limit' } };
    const readToEnd = async ({ stream }: { stream: Readable }) => {
      const closed = once(stream, 'close');
      await buffer(stream);
      await closed;
    };

    it('a third conversion of the user → 429 conversion_limit, nothing received or recorded', async () => {
      const first = hold();
      const second = hold();
      const third = jest.fn(receive);

      await expect(run(third)).rejects.toMatchObject(LIMIT);
      expect(third).not.toHaveBeenCalled();
      expect(rows).toEqual([]);

      first.finish();
      second.finish();
      for (const finished of await Promise.all([first.running, second.running])) {
        await readToEnd(finished);
      }
      expect(rows).toHaveLength(2);
      await until(async () => (await leftFiles()).length === 0);
    });

    it('the slot is held until the result stream closes, then a new conversion passes', async () => {
      settings.maxConcurrentPerUser = 1;
      const finished = await run();

      await expect(run()).rejects.toMatchObject(LIMIT);
      await readToEnd(finished);

      (await run()).stream.destroy();
    });

    it('a result destroyed without reading (the client went away) frees the slot', async () => {
      settings.maxConcurrentPerUser = 1;
      const { stream } = await run();
      const closed = once(stream, 'close');

      stream.destroy();
      await closed;

      (await run()).stream.destroy();
    });

    it.each<[string, () => Promise<unknown>]>([
      ['an unknown pair', () => run(async (path) => ({ ...(await receive(path)), target: 'c' }))],
      ['a rejected upload', () => run(() => Promise.reject(new HttpException('no', 400)))],
      [
        'a failed conversion',
        () => {
          convert.mockResolvedValueOnce({ ok: false, code: 'invalid_syntax' });
          return run();
        },
      ],
      [
        'a timeout',
        () => {
          convert.mockResolvedValueOnce({ ok: false, code: 'timeout' });
          return run();
        },
      ],
      [
        'an unavailable temporary area',
        () => {
          jest
            .spyOn(TempFiles.prototype, 'create')
            .mockRejectedValueOnce(new TempAreaUnavailableError('ENOSPC'));
          return run();
        },
      ],
      [
        'a full pool',
        () => {
          convert.mockRejectedValueOnce(new ConversionPoolBusyError());
          return run();
        },
      ],
      [
        'an unavailable history',
        () => {
          record.mockRejectedValueOnce(new Error('db down'));
          return run();
        },
      ],
    ])('the slot is free after %s', async (_case, failing) => {
      settings.maxConcurrentPerUser = 1;

      await expect(failing()).rejects.toBeInstanceOf(HttpException);

      const finished = await run();
      expect((await buffer(finished.stream)).toString()).toBe('result');
    });

    it('another user is not limited by the first one', async () => {
      settings.maxConcurrentPerUser = 1;
      const first = hold();

      await expect(run()).rejects.toMatchObject(LIMIT);
      const other = await run(receive, 'user-2');
      expect(other.size).toBe(6);
      other.stream.destroy();

      first.finish();
      (await first.running).stream.destroy();
    });
  });
});

/** Descriptors of the result files the runner has opened; -1 = closed. */
const openedDescriptors = async (): Promise<number[]> => {
  const handles = await Promise.all(
    jest.mocked(open).mock.results.map(({ value }) => value as ReturnType<typeof open>),
  );
  return handles.map(({ fd }) => fd);
};

/** The files go away just after the stream closes: waits for the condition, not for a time. */
async function until(condition: () => Promise<boolean>): Promise<void> {
  while (!(await condition())) await new Promise((resolve) => setImmediate(resolve));
}
