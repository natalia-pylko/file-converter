import { existsSync } from 'node:fs';
import { mkdtemp, open, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';

import { HttpException, Logger } from '@nestjs/common';

import { ConversionPoolBusyError } from './conversion-pool-busy.error';
import { ConverterRegistry } from './converter.registry';
import type { ConversionErrorCode, ConversionTask, Converter } from './converter.types';
import { TempAreaUnavailableError } from './temp/temp-area-unavailable.error';
import { TempFiles } from './temp/temp-files';
import { TransformationType } from './transformation-type.enum';
import { TransformationRunner } from './transformation.runner';
import { TransformationsAudit } from './transformations.audit';
import type { TransformationsRepository } from './transformations.repository';
import type { TransformationsSettings } from './transformations.settings';
import type { NewTransformation, ReceivedInput } from './transformations.types';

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
  let log: jest.SpyInstance;
  const input: ReceivedInput = { source: 'a', target: 'b', inputSize: 5 };

  const receive = async (inputPath: string): Promise<ReceivedInput> => {
    await writeFile(inputPath, 'input');
    return input;
  };
  const run = (receiver = receive) => runner.run('user-1', TransformationType.File, receiver);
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
    for (const level of ['warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation();
    }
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
    const settings = { tempDir, timeoutMs: 30_000 } as TransformationsSettings;
    runner = new TransformationRunner(
      registry,
      new TempFiles(settings),
      { record } as unknown as TransformationsRepository,
      settings,
      new TransformationsAudit(),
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
