import sharp from 'sharp';

import { AppLogger } from '@/core/logging/app-logger';
import { TextConversionPool } from '@/modules/transformations/text/pool/text-conversion.pool';
import { TransformationsRepository } from '@/modules/transformations/transformations.repository';

import { FormPart } from '../users/photo/photo-kit';
import { Actor, signIn } from '../users/users-kit';
import {
  ConvertApp,
  convertForm,
  imageForm,
  IMAGES_URL,
  postConvert,
  resetConvertWorld,
  startConvertApp,
} from './convert-kit';

/** In every document below; never allowed in a log line. */
const MARKER = 'CONTENT_MARKER';

describe('Audit of conversions (e2e)', () => {
  let world: ConvertApp;
  let app: ConvertApp['app'];
  let actor: Actor;

  beforeAll(async () => {
    world = await startConvertApp();
    app = world.app;
    app.useLogger(AppLogger.create('production'));
  });

  beforeEach(async () => {
    await resetConvertWorld(app);
    actor = await signIn(app, 'audit@example.com');
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => world?.close());

  /** The process streams, not one logger: whoever prints is caught. */
  const logsOf = async (parts: FormPart[], url?: string) => {
    const written: string[] = [];
    const spies = [process.stdout, process.stderr].map((stream) =>
      jest.spyOn(stream, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      }),
    );
    let res: Awaited<ReturnType<typeof postConvert>>;
    try {
      res = await postConvert(app, parts, actor, { 'x-request-id': 'audit-request' }, url);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    const output = written.join('');
    const events = output
      .split('\n')
      .filter((line) => line.includes('"event":"transformation_'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    for (const secret of [
      MARKER,
      'private-name',
      '.input',
      '.output',
      'e2e-convert-',
      actor.cookies.access_token,
    ]) {
      expect(output).not.toContain(secret);
    }
    return { res, output, events };
  };

  it('an image: the dimensions of the result are there, EXIF is not', async () => {
    const jpeg = await sharp({
      create: { width: 30, height: 20, channels: 3, background: '#3a7' },
    })
      .jpeg()
      .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: MARKER } } })
      .toBuffer();

    const { res, events } = await logsOf(imageForm('jpeg', 'png', jpeg), IMAGES_URL);

    expect(res.statusCode).toBe(200);
    expect(events).toEqual([
      expect.objectContaining({
        event: 'transformation_succeeded',
        type: 'image',
        sourceFormat: 'jpeg',
        targetFormat: 'png',
        userId: actor.id,
        transformationId: res.headers['x-transformation-id'],
        inputSize: jpeg.length,
        outputSize: res.rawPayload.length,
        width: 20,
        height: 30,
      }),
    ]);
  });

  it('an SVG: the dimensions are there, its text is not', async () => {
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><title>${MARKER}</title></svg>`,
    );

    const { res, events } = await logsOf(imageForm('svg', 'png', svg), IMAGES_URL);

    expect(res.statusCode).toBe(200);
    expect(events).toEqual([
      expect.objectContaining({
        event: 'transformation_succeeded',
        sourceFormat: 'svg',
        targetFormat: 'png',
        width: 40,
        height: 20,
      }),
    ]);
  });

  it('success: one event with every field of the course', async () => {
    const text = `a\n${MARKER}`;

    const { res, events } = await logsOf(convertForm('csv', 'json', text));

    expect(events).toEqual([
      expect.objectContaining({
        event: 'transformation_succeeded',
        result: 'success',
        requestId: 'audit-request',
        transformationId: res.headers['x-transformation-id'],
        userId: actor.id,
        type: 'file',
        sourceFormat: 'csv',
        targetFormat: 'json',
        inputSize: text.length,
        outputSize: Number(res.headers['content-length']),
        durationMs: expect.any(Number) as number,
      }),
    ]);
  });

  it.each([
    ['json', 'csv', `{"${MARKER}`, 'invalid_syntax'],
    ['xml', 'json', `<${MARKER}><b></${MARKER}>`, 'invalid_syntax'],
    ['yaml', 'json', `!${MARKER} x`, 'invalid_syntax'],
    ['csv', 'json', `a\n"${MARKER}`, 'invalid_syntax'],
    ['json', 'csv', `[{"${MARKER}":[]}]`, 'unsupported_structure'],
  ])('failure %s → %s (%s): the code, not the message of the library', async (...row) => {
    const [source, target, text, errorCode] = row;

    const { events } = await logsOf(convertForm(source, target, text));

    expect(events).toEqual([
      expect.objectContaining({
        event: 'transformation_failed',
        result: 'error',
        errorCode,
        requestId: 'audit-request',
        transformationId: expect.any(String) as string,
        userId: actor.id,
        sourceFormat: source,
        targetFormat: target,
        inputSize: text.length,
        durationMs: expect.any(Number) as number,
      }),
    ]);
  });

  it('rejected before the conversion', async () => {
    const { events } = await logsOf(convertForm('txt', 'json', MARKER));

    expect(events).toEqual([
      expect.objectContaining({
        event: 'transformation_rejected',
        result: 'rejected',
        errorCode: 'format_unsupported',
        requestId: 'audit-request',
        userId: actor.id,
        type: 'file',
      }),
    ]);
  });

  it('500: an unexpected failure in the thread', async () => {
    const pool = app.get(TextConversionPool);
    const run = pool.run.bind(pool) as TextConversionPool['run'];
    // An unknown format is a TypeError inside the worker.
    jest
      .spyOn(pool, 'run')
      .mockImplementation((job, signal) =>
        run({ ...job, source: MARKER as (typeof job)['source'] }, signal),
      );

    const { res, output, events } = await logsOf(convertForm('csv', 'json', `a\n${MARKER}`));

    expect(res.statusCode).toBe(500);
    expect(events.map(({ event, errorCode }) => [event, errorCode])).toEqual([
      ['transformation_worker_failed', undefined],
      ['transformation_failed', 'internal_error'],
    ]);
    expect(output).toContain('"errorName":"TypeError"');
  });

  it('503: the history is down; the code of the cause without its message', async () => {
    const cause = Object.assign(new Error(MARKER), { code: '57P01' });
    jest.spyOn(app.get(TransformationsRepository), 'record').mockRejectedValue(cause);

    const { res, events } = await logsOf(convertForm('csv', 'json', `a\n${MARKER}`));

    expect(res.statusCode).toBe(503);
    expect(events).toEqual([
      expect.objectContaining({
        event: 'transformation_rejected',
        errorCode: 'history_unavailable',
        causeCode: '57P01',
        sourceFormat: 'csv',
      }),
    ]);
  });
});
