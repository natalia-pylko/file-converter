import { rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { dirname } from 'node:path';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';
import { ConversionPoolBusyError } from '@/modules/transformations/conversion-pool-busy.error';
import { ImageConversionProcesses } from '@/modules/transformations/image/process/image-conversion.processes';
import { ResultStaging } from '@/modules/transformations/storage/result-staging';
import { ResultStorage } from '@/modules/transformations/storage/result-storage';
import { ResultStorageUnavailableError } from '@/modules/transformations/storage/result-storage-unavailable.error';
import { TextConversionPool } from '@/modules/transformations/text/pool/text-conversion.pool';
import { TransformationsRepository } from '@/modules/transformations/transformations.repository';

import { resetRbac } from '../rbac/rbac-test-kit';
import { BOUNDARY, formBody, FormPart } from '../users/photo/photo-kit';
import { Actor, PERMISSION_DENIED, setStatus, signIn } from '../users/users-kit';
import {
  ConvertApp,
  convertForm,
  historyRows,
  imageForm,
  IMAGES_URL,
  postConvert,
  resetConvertWorld,
  sourceFile,
  startConvertApp,
  until,
} from './convert-kit';

const UUID = /^[0-9a-f-]{36}$/;
/** About a second of work on a free machine; larger would not fit the test timeout on a busy one. */
const HEAVY_CSV = `a,b,c\n${'v,v,v\n'.repeat(120_000)}`;

const TREE_JSON =
  '{"rows":{"row":{"field":[{"@name":"имя","#text":"Анна, 🙂"},{"@name":"n","#text":"001"}]}}}';
const TREE_YAML = `rows:\n  row:\n    field:\n      - '@name': имя\n        '#text': Анна, 🙂\n      - '@name': 'n'\n        '#text': '001'\n`;
const CSV = 'имя,n\n"Анна, 🙂",001\n';
const JSON_TABLE = '[{"имя":"Анна, 🙂","n":"001"}]';
const YAML_TABLE = `- имя: Анна, 🙂\n  'n': '001'\n`;
const XML =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<rows><row><field name="имя">Анна, 🙂</field><field name="n">001</field></row></rows>\n';

describe('POST /api/convert, GET /api/convert/formats (e2e)', () => {
  let world: ConvertApp;
  let app: ConvertApp['app'];
  let actor: Actor;

  // One app for the file: a new one per test would start its threads again.
  beforeAll(async () => {
    world = await startConvertApp();
    app = world.app;
  });

  beforeEach(async () => {
    await resetConvertWorld(app);
    actor = await signIn(app, 'converter@example.com');
    // signIn does not look at the answers: without this a failed login shows up later as a strange 401.
    expect(actor.cookies.access_token).toEqual(expect.any(String));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    // After every outcome, this test's included.
    await until(async () => (await world.tempFiles()).length === 0);
  });

  afterAll(() => world?.close());

  const send = (parts: FormPart[], headers?: Record<string, string>) =>
    postConvert(app, parts, actor, headers);
  const convert = (source: string, target: string, text: string | Buffer) =>
    send(convertForm(source, target, text));
  const withSettings = async (
    changes: Partial<ConvertApp['settings']>,
    action: () => Promise<void>,
  ) => {
    const before = { ...world.settings };
    Object.assign(world.settings, changes);
    try {
      await action();
    } finally {
      Object.assign(world.settings, before);
    }
  };

  describe('the twelve directions', () => {
    it.each([
      ['csv', 'json', CSV, JSON_TABLE, 'application/json'],
      ['csv', 'xml', CSV, XML, 'application/xml'],
      ['csv', 'yaml', CSV, YAML_TABLE, 'application/yaml'],
      ['json', 'csv', JSON_TABLE, CSV, 'text/csv'],
      ['json', 'xml', TREE_JSON, XML, 'application/xml'],
      ['json', 'yaml', TREE_JSON, TREE_YAML, 'application/yaml'],
      ['xml', 'csv', XML, CSV, 'text/csv'],
      ['xml', 'json', XML, TREE_JSON, 'application/json'],
      ['xml', 'yaml', XML, TREE_YAML, 'application/yaml'],
      ['yaml', 'csv', YAML_TABLE, CSV, 'text/csv'],
      ['yaml', 'json', TREE_YAML, TREE_JSON, 'application/json'],
      ['yaml', 'xml', TREE_YAML, XML, 'application/xml'],
    ])('%s → %s', async (source, target, text, expected, contentType) => {
      const res = await convert(source, target, text);

      expect(res.body).toBe(expected);
      expect(res.statusCode).toBe(200);
      expect(res.headers).toMatchObject({
        'content-type': `${contentType}; charset=utf-8`,
        'content-disposition': `attachment; filename="converted.${target}"`,
        'content-length': String(Buffer.byteLength(expected)),
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
        'x-transformation-id': expect.stringMatching(UUID) as string,
        'x-save-status': 'not_requested',
      });
      expect(await historyRows(app)).toEqual([
        expect.objectContaining({
          id: res.headers['x-transformation-id'],
          user_id: actor.id,
          type: 'file',
          source_format: source,
          target_format: target,
          status: 'success',
          input_size: Buffer.byteLength(text),
          output_size: Buffer.byteLength(expected),
          error_code: null,
        }),
      ]);
    });
  });

  it('GET /api/convert/formats answers exactly as in the course', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/convert/formats',
      cookies: actor.cookies,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { source: 'csv', target: ['json', 'xml', 'yaml'] },
      { source: 'json', target: ['csv', 'xml', 'yaml'] },
      { source: 'xml', target: ['csv', 'json', 'yaml'] },
      { source: 'yaml', target: ['csv', 'json', 'xml'] },
    ]);
  });

  describe('save', () => {
    const saving = (value: string) => [...convertForm('csv', 'json', CSV), { name: 'save', value }];

    it('save=true: pending, the row holds the key of the staged copy', async () => {
      const res = await send(saving('true'));

      expect(res.statusCode).toBe(200);
      expect(res.headers['x-save-status']).toBe('pending');
      const [row] = await historyRows(app);
      expect(row).toMatchObject({
        storage_status: 'pending',
        stored_file_key: expect.stringMatching(UUID) as string,
        storage_error_code: null,
      });
      expect((await world.readStaged(row.stored_file_key!)).toString()).toBe(JSON_TABLE);
    });

    it.each([
      ['save=false', saving('false')],
      ['no save', convertForm('csv', 'json', CSV)],
    ])('%s: not_requested, nothing is staged', async (_case, parts) => {
      const before = await world.stagedFiles();

      const res = await send(parts);

      expect(res.statusCode).toBe(200);
      expect(res.headers['x-save-status']).toBe('not_requested');
      expect(await historyRows(app)).toEqual([
        expect.objectContaining({ storage_status: 'not_requested', stored_file_key: null }),
      ]);
      expect(await world.stagedFiles()).toEqual(before);
    });
  });

  describe('access: the file is not read', () => {
    // Not even multipart: a handler that looked at the body would answer 400.
    const broken = { method: 'POST' as const, url: '/api/convert', payload: { not: 'a form' } };
    const formats = { method: 'GET' as const, url: '/api/convert/formats' };

    it('401 without a session', async () => {
      for (const request of [broken, formats]) {
        const res = await app.inject(request);
        expect(res.statusCode).toBe(401);
        expect(res.json()).toMatchObject({ code: 'invalid_session' });
      }
    });

    it('403 without transformations@convert', async () => {
      await resetRbac(app);

      for (const request of [broken, formats]) {
        const res = await app.inject({ ...request, cookies: actor.cookies });
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual(PERMISSION_DENIED);
      }
      expect(await historyRows(app)).toEqual([]);
    });

    it('403 csrf_rejected for a foreign Origin; a trusted one needs the CSRF header', async () => {
      const [origin] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));
      const parts = convertForm('csv', 'json', CSV);

      for (const headers of [{ origin: 'https://evil.example.com' }, { origin }]) {
        const res = await send(parts, headers);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
      }
      expect((await send(parts, { origin, 'x-csrf-protection': '1' })).statusCode).toBe(200);
      expect(await historyRows(app)).toHaveLength(1);
    });
  });

  describe('per-user limit', () => {
    const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');

    /** The next run of the pool waits for `open`; `reached` resolves when a request gets there. */
    const holdNext = (service: object) => {
      const pool = service as { run(...args: unknown[]): Promise<unknown> };
      let arrive!: () => void;
      let open!: () => void;
      const reached = new Promise<void>((resolve) => (arrive = resolve));
      const gate = new Promise<void>((resolve) => (open = resolve));
      const original = pool.run.bind(pool) as typeof pool.run;
      jest.spyOn(pool, 'run').mockImplementationOnce(async (...args: unknown[]) => {
        arrive();
        await gate;
        return original(...args);
      });
      return { reached, open };
    };
    // Released when the result stream closes, which may be just after the answer.
    const slotsFreed = () => until(async () => (await world.tempFiles()).length === 0);

    it('one text and one image conversion running: the next is 429, another user passes', async () => {
      const other = await signIn(app, 'other@example.com');
      const text = holdNext(app.get(TextConversionPool));
      const image = holdNext(app.get(ImageConversionProcesses));
      // `then` starts the injected request.
      const running = [
        convert('csv', 'json', CSV).then((res) => res),
        postConvert(app, imageForm('svg', 'png', SVG), actor, {}, IMAGES_URL).then((res) => res),
      ];
      try {
        await Promise.all([text.reached, image.reached]);

        const third = await convert('csv', 'json', CSV);

        expect(third.statusCode).toBe(429);
        expect(third.json()).toMatchObject({ statusCode: 429, code: 'conversion_limit' });
        expect((await postConvert(app, convertForm('csv', 'json', CSV), other)).statusCode).toBe(
          200,
        );
      } finally {
        text.open();
        image.open();
      }
      expect((await Promise.all(running)).map((res) => res.statusCode)).toEqual([200, 200]);
      // The two held ones and the other user's: nothing for the refused one.
      expect((await historyRows(app)).filter((row) => row.user_id === actor.id)).toHaveLength(2);
      expect(await historyRows(app)).toHaveLength(3);
      await slotsFreed();

      expect((await convert('csv', 'json', CSV)).statusCode).toBe(200);
    });

    it('a failed conversion frees the slot', async () => {
      await withSettings({ maxConcurrentPerUser: 1 }, async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          const res = await convert('json', 'csv', '{"broken');

          expect(res.statusCode).toBe(400);
          expect(res.json()).toMatchObject({ code: 'invalid_syntax' });
        }
      });
    });
  });

  describe('rejected before the conversion: no history row', () => {
    it.each<[string, number, string, FormPart[]]>([
      ['no targetFormat', 400, 'convert_invalid_request', [sourceFile('csv', CSV)]],
      ['an empty file', 400, 'convert_invalid_request', convertForm('csv', 'json', '')],
      [
        'save=yes',
        400,
        'convert_invalid_request',
        [...convertForm('csv', 'json', CSV), { name: 'save', value: 'yes' }],
      ],
      ['an unknown extension', 415, 'format_unsupported', convertForm('txt', 'json', CSV)],
      ['an unknown target', 415, 'format_unsupported', convertForm('csv', 'pdf', CSV)],
      ['the same format', 415, 'format_unsupported', convertForm('csv', 'csv', CSV)],
      [
        'a file over the limit',
        413,
        'file_too_large',
        convertForm('json', 'csv', `"${'x'.repeat(999)}"`),
      ],
    ])('%s → %i %s', async (_case, status, code, parts) => {
      const res = await send(parts);

      expect(res.statusCode).toBe(status);
      expect(res.json()).toMatchObject({ statusCode: status, code });
      expect(await historyRows(app)).toEqual([]);
    });

    it('a full queue → 503 conversion_busy', async () => {
      jest
        .spyOn(app.get(TextConversionPool), 'run')
        .mockRejectedValue(new ConversionPoolBusyError());

      const res = await convert('csv', 'json', CSV);

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: 'conversion_busy' });
      expect(await historyRows(app)).toEqual([]);
    });
  });

  describe('failed conversion: an error row and a safe answer', () => {
    it.each([
      ['broken syntax', 'json', 'csv', '{"SECRET', 400, 'invalid_syntax'],
      ['a wrong encoding', 'csv', 'json', Buffer.from([0x61, 0xc0]), 400, 'invalid_encoding'],
      ['a nested value for CSV', 'json', 'csv', '[{"SECRET":{}}]', 400, 'unsupported_structure'],
      [
        'an external entity',
        'xml',
        'json',
        '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>',
        400,
        'unsupported_structure',
      ],
      ['binary content', 'csv', 'json', 'SECRET\0', 415, 'binary_content'],
      [
        '101 levels',
        'json',
        'yaml',
        '['.repeat(101) + ']'.repeat(101),
        413,
        'document_too_complex',
      ],
    ])('%s: %s → %s', async (_case, source, target, text, status, code) => {
      const res = await convert(source, target, text);

      expect(res.statusCode).toBe(status);
      expect(res.json()).toMatchObject({ statusCode: status, code });
      expect(res.body).not.toMatch(/SECRET|passwd|private-name/);
      expect(res.headers['content-disposition']).toBeUndefined();
      expect(await historyRows(app)).toEqual([
        expect.objectContaining({
          source_format: source,
          target_format: target,
          status: 'error',
          error_code: code,
          output_size: null,
        }),
      ]);
    });

    it('a result over the limit → 413 result_too_large', async () => {
      const pool = app.get(TextConversionPool);
      const run = pool.run.bind(pool) as TextConversionPool['run'];
      jest
        .spyOn(pool, 'run')
        .mockImplementation((job, signal) => run({ ...job, maxOutputBytes: 10 }, signal));

      const res = await convert('csv', 'json', CSV);

      expect(res.statusCode).toBe(413);
      expect(res.json()).toMatchObject({ code: 'result_too_large' });
    });

    it('no result in time → 504 conversion_timeout; the next request passes', async () => {
      await withSettings({ timeoutMs: 50 }, async () => {
        const res = await convert('csv', 'json', HEAVY_CSV);

        expect(res.statusCode).toBe(504);
        expect(res.json()).toMatchObject({ code: 'conversion_timeout' });
      });
      expect(await historyRows(app)).toEqual([
        expect.objectContaining({ status: 'error', error_code: 'timeout' }),
      ]);
      expect((await convert('csv', 'json', CSV)).statusCode).toBe(200);
    });

    it('an unexpected failure → 500 without details', async () => {
      jest
        .spyOn(app.get(TextConversionPool), 'run')
        .mockResolvedValue({ ok: false, code: 'internal_error', errorName: 'TypeError' });

      const res = await convert('csv', 'json', CSV);

      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ statusCode: 500, message: 'Internal Server Error' });
      expect(await historyRows(app)).toEqual([
        expect.objectContaining({ error_code: 'internal_error' }),
      ]);
    });
  });

  it('the history is unavailable → 503 and not a byte of the result', async () => {
    jest.spyOn(app.get(TransformationsRepository), 'record').mockRejectedValue(new Error('db'));

    const res = await convert('csv', 'json', CSV);

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'history_unavailable' });
    expect(res.body).not.toContain('Анна');
  });

  it('the temporary area is unavailable → 503', async () => {
    // A file where the folder should be.
    const blocked = `${dirname(world.settings.tempDir)}/blocked`;
    await writeFile(blocked, 'x');

    await withSettings({ tempDir: `${blocked}/tmp` }, async () => {
      const res = await convert('csv', 'json', CSV);

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: 'temp_area_unavailable' });
    });
    await rm(blocked);
    expect(await historyRows(app)).toEqual([]);
  });

  it('the user is blocked while the file is converted → 401, no result, no row', async () => {
    const pool = app.get(TextConversionPool);
    const run = pool.run.bind(pool) as TextConversionPool['run'];
    jest.spyOn(pool, 'run').mockImplementation(async (job, signal) => {
      await setStatus(app, actor.id, 'blocked');
      return run(job, signal);
    });

    const res = await convert('csv', 'json', CSV);

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'invalid_session' });
    expect(await historyRows(app)).toEqual([]);
  });

  it('other requests are answered while a long conversion runs', async () => {
    const started = new Promise<void>((resolve) => {
      const pool = app.get(TextConversionPool);
      const run = pool.run.bind(pool) as TextConversionPool['run'];
      jest.spyOn(pool, 'run').mockImplementation((job, signal) => {
        resolve();
        return run(job, signal);
      });
    });
    let finished = false;
    const long = convert('csv', 'json', HEAVY_CSV).then((res) => {
      finished = true;
      return res;
    });
    // The upload is over: from here on only the conversion takes time.
    await started;

    let answered = 0;
    while (!finished && answered < 5) {
      const res = await app.inject({ method: 'GET', url: '/health/live' });
      expect(res.statusCode).toBe(200);
      answered += 1;
    }

    expect(answered).toBe(5);
    expect(finished).toBe(false);
    expect((await long).statusCode).toBe(200);
  });

  describe('over a real connection', () => {
    let port: number;

    beforeAll(async () => {
      // Read once at listen: the default 30 s would outlast the test of a slow upload.
      Object.assign(app.getHttpServer(), { connectionsCheckingInterval: 100 });
      await app.listen(0, '127.0.0.1');
      ({ port } = app.getHttpServer().address() as { port: number });
    });

    const requestHead = (length: number, extra = '') =>
      `POST /api/convert HTTP/1.1\r\nHost: localhost\r\nCookie: access_token=${actor.cookies.access_token}\r\n` +
      `Content-Type: multipart/form-data; boundary=${BOUNDARY}\r\nContent-Length: ${length}\r\n${extra}\r\n`;

    it.each([
      ['plain', ''],
      ['compressed', 'Accept-Encoding: gzip\r\n'],
    ])('the client leaves in the middle of a %s answer → no files left', async (_case, extra) => {
      const body = formBody(convertForm('csv', 'json', HEAVY_CSV));
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      socket.write(requestHead(body.length, extra));
      socket.write(body);

      const [status] = await new Promise<string[]>((resolve) => {
        socket.once('data', (chunk) => resolve(chunk.toString('latin1').split('\r\n')));
      });
      socket.destroy();

      expect(status).toBe('HTTP/1.1 200 OK');
      await until(async () => (await world.tempFiles()).length === 0);
    });

    it('the client leaves while the file is converted → no files left', async () => {
      const body = formBody(convertForm('csv', 'json', HEAVY_CSV));
      const pool = app.get(TextConversionPool);
      const run = pool.run.bind(pool) as TextConversionPool['run'];
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      jest.spyOn(pool, 'run').mockImplementation((job, signal) => {
        socket.destroy();
        return run(job, signal);
      });
      socket.write(requestHead(body.length));
      socket.write(body);

      await until(async () => (await historyRows(app)).length === 1);
      await until(async () => (await world.tempFiles()).length === 0);
    });

    it('the client leaves in the middle of the upload → no files left, no row', async () => {
      const body = formBody(convertForm('csv', 'json', HEAVY_CSV));
      const socket = connect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      socket.write(requestHead(body.length));
      socket.write(body.subarray(0, 100_000));
      await until(async () => (await world.tempFiles()).length > 0);

      socket.destroy();

      await until(async () => (await world.tempFiles()).length === 0);
      expect(await historyRows(app)).toEqual([]);
    });

    it('the client never finishes the upload → 408, no files left, no row', async () => {
      const server = app.getHttpServer();
      const { requestTimeout, headersTimeout } = server;
      Object.assign(server, { requestTimeout: 1000, headersTimeout: 1000 });
      const body = formBody(convertForm('csv', 'json', HEAVY_CSV));
      const socket = connect(port, '127.0.0.1');
      let answer = '';
      socket.on('data', (chunk) => (answer += chunk.toString('latin1')));
      const closed = new Promise((resolve) => socket.once('close', resolve));

      try {
        socket.write(requestHead(body.length));
        socket.write(body.subarray(0, 100_000));
        await until(async () => (await world.tempFiles()).length > 0);
        await closed;
      } finally {
        Object.assign(server, { requestTimeout, headersTimeout });
        socket.destroy();
      }

      expect(answer).toMatch(/^HTTP\/1\.1 408 /);
      await until(async () => (await world.tempFiles()).length === 0);
      expect(await historyRows(app)).toEqual([]);
    });
  });
});

describe('POST /api/convert with a broken storage (e2e)', () => {
  let world: ConvertApp;
  let actor: Actor;
  const fail = () => Promise.reject(new ResultStorageUnavailableError('EIO'));
  const storage = { save: jest.fn(fail), read: jest.fn(fail), delete: jest.fn(fail) };

  beforeAll(async () => {
    world = await startConvertApp([
      { provide: ResultStorage, useValue: storage },
      { provide: ResultStaging, useValue: { put: fail, remove: () => Promise.resolve() } },
    ]);
  });

  beforeEach(async () => {
    await resetConvertWorld(world.app);
    actor = await signIn(world.app, 'broken@example.com');
  });

  afterAll(() => world?.close());

  const convert = (save: string) =>
    postConvert(
      world.app,
      [...convertForm('csv', 'json', CSV), { name: 'save', value: save }],
      actor,
    );

  it('the copy cannot be staged → 200 with the file, the row is error', async () => {
    const res = await convert('true');

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe(JSON_TABLE);
    expect(res.headers['x-save-status']).toBe('error');
    expect(await historyRows(world.app)).toEqual([
      expect.objectContaining({
        status: 'success',
        storage_status: 'error',
        stored_file_key: null,
        storage_error_code: 'staging_failed',
      }),
    ]);
  });

  it('a conversion never calls the storage itself', async () => {
    expect((await convert('false')).statusCode).toBe(200);
    expect((await convert('true')).statusCode).toBe(200);
    expect(storage.save).not.toHaveBeenCalled();
  });
});
