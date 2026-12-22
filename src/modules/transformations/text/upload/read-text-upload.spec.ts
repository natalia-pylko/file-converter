import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { HttpException } from '@nestjs/common';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';

import { MULTIPART_LIMITS } from '@/core/http/request/multipart.constants';

import { TempAreaUnavailableError } from '../../temp/temp-area-unavailable.error';
import { readTextUpload } from './read-text-upload';

const BOUNDARY = 'test-boundary';
const LIMITS = { csv: 40, json: 30, xml: 20, yaml: 10 };

interface Part {
  name: string;
  value: Buffer | string;
  filename?: string;
  type?: string;
}

const formBody = (parts: Part[]): Buffer =>
  Buffer.concat([
    ...parts.flatMap((part) => [
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${part.name}"` +
          (part.filename === undefined ? '' : `; filename="${part.filename}"`) +
          '\r\n' +
          (part.type ? `Content-Type: ${part.type}\r\n` : '') +
          '\r\n',
      ),
      Buffer.from(part.value),
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${BOUNDARY}--\r\n`),
  ]);

const file = (overrides: Partial<Part> = {}): Part => ({
  name: 'file',
  value: 'a\n1',
  filename: 'data.csv',
  type: 'text/csv',
  ...overrides,
});
const field = (name: string, value: string): Part => ({ name, value });
const target = (value = 'json') => field('targetFormat', value);

describe('readTextUpload', () => {
  let app: FastifyInstance;
  let dir: string;
  let inputPath: string;
  let onRead: (outcome: Promise<unknown>) => void = () => undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'text-upload-'));
    inputPath = join(dir, 'input');
    app = Fastify();
    await app.register(multipart, { limits: MULTIPART_LIMITS, throwFileSizeLimit: true });
    app.post('/upload', async (request, reply) => {
      const reading = readTextUpload(request, inputPath, { maxInputBytes: LIMITS });
      onRead(reading.catch((error: unknown) => error));
      try {
        return await reading;
      } catch (error) {
        if (error instanceof HttpException) {
          return reply.code(error.getStatus()).send(error.getResponse());
        }
        return reply.code(500).send({ name: (error as Error).name });
      }
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  const send = async (
    payload: Buffer | string,
    contentType = `multipart/form-data; boundary=${BOUNDARY}`,
  ) => {
    const res = await app.inject({
      method: 'POST',
      url: '/upload',
      headers: { 'content-type': contentType },
      payload,
    });
    return { status: res.statusCode, body: res.json<Record<string, unknown>>() };
  };
  const rejected = (status: number, code: string) => ({
    status,
    body: expect.objectContaining({ code }) as unknown,
  });

  it('writes the file to the given path and returns the parameters', async () => {
    const res = await send(formBody([file({ value: 'имя\nАнна' }), target('xml')]));

    expect(res).toEqual({
      status: 200,
      body: { source: 'csv', target: 'xml', save: false, inputSize: 15 },
    });
    expect(await readFile(inputPath, 'utf8')).toBe('имя\nАнна');
  });

  it('the fields may come before the file', async () => {
    const res = await send(formBody([field('save', 'true'), target(), file()]));

    expect(res.body).toEqual({ source: 'csv', target: 'json', save: true, inputSize: 3 });
  });

  it('save=false is the same as no save', async () => {
    expect((await send(formBody([file(), target(), field('save', 'false')]))).body.save).toBe(
      false,
    );
  });

  describe('source format', () => {
    it.each([
      ['data.CSV', 'text/csv', 'csv'],
      ['data.json', 'application/json', 'json'],
      ['data.xml', 'text/xml', 'xml'],
      ['data.yaml', 'application/yaml', 'yaml'],
      ['data.yml', 'application/x-yaml', 'yaml'],
      ['a.csv.json', 'application/json', 'json'],
      ['data.csv', 'application/vnd.ms-excel', 'csv'],
      ['data.csv', 'Text/CSV; charset=utf-8', 'csv'],
      ['data.yml', 'application/octet-stream', 'yaml'],
      ['data.json', 'text/plain', 'json'],
    ])('%s with %s → %s', async (filename, type, source) => {
      const to = source === 'csv' ? 'json' : 'csv';

      const res = await send(formBody([file({ filename, type }), target(to)]));

      expect(res).toMatchObject({ status: 200, body: { source } });
    });

    it.each([
      ['an unknown extension', { filename: 'data.txt', type: 'text/plain' }],
      ['no extension', { filename: 'csv' }],
      ['a second extension', { filename: 'data.csv.exe' }],
      ['a MIME type of another format', { filename: 'data.csv', type: 'application/json' }],
      ['an image', { filename: 'data.csv', type: 'image/png' }],
    ])('415 for %s', async (_case, overrides) => {
      expect(await send(formBody([file(overrides), target()]))).toEqual(
        rejected(415, 'format_unsupported'),
      );
    });

    it('a path in the file name does not matter', async () => {
      const res = await send(formBody([file({ filename: '../../evil.csv' }), target()]));

      expect(res.status).toBe(200);
      expect(await readdir(dir)).toEqual(['input']);
    });
  });

  describe('target format', () => {
    it.each(['pdf', 'JSON', '', 'toString', 'csv'])('415 for "%s"', async (value) => {
      expect(await send(formBody([file(), target(value)]))).toEqual(
        rejected(415, 'format_unsupported'),
      );
    });

    it('415 when it comes first too', async () => {
      expect(await send(formBody([target('csv'), file()]))).toEqual(
        rejected(415, 'format_unsupported'),
      );
    });
  });

  describe('size', () => {
    it.each([
      ['csv', 'json', 40],
      ['json', 'csv', 30],
      ['xml', 'csv', 20],
      ['yaml', 'csv', 10],
    ] as const)('%s: exactly the limit passes, one byte more → 413', async (source, to, limit) => {
      const upload = async (size: number) => {
        const value = 'x'.repeat(size);
        await rm(inputPath, { force: true });
        return send(
          formBody([file({ filename: `d.${source}`, type: 'text/plain', value }), target(to)]),
        );
      };

      expect(await upload(limit)).toMatchObject({ status: 200, body: { inputSize: limit } });
      expect(await upload(limit + 1)).toEqual(rejected(413, 'file_too_large'));
    });

    it('a much larger file is not written past the limit', async () => {
      const res = await send(formBody([file({ value: 'x'.repeat(100_000) }), target()]));

      expect(res).toEqual(rejected(413, 'file_too_large'));
      expect((await readFile(inputPath)).length).toBeLessThanOrEqual(LIMITS.csv);
    });

    it('400 for an empty file', async () => {
      expect(await send(formBody([file({ value: '' }), target()]))).toEqual(
        rejected(400, 'convert_invalid_request'),
      );
    });
  });

  it.each<[string, Part[]]>([
    ['no parts', []],
    ['no file', [target()]],
    ['no targetFormat', [file()]],
    ['a repeated targetFormat', [file(), target('json'), target('json')]],
    ['a file in another field', [file({ name: 'document' }), target()]],
    ['a text field instead of a file', [field('file', 'a\n1'), target()]],
    ['a second file', [file(), file(), target()]],
    ['a file as targetFormat', [file(), file({ name: 'targetFormat', value: 'json' })]],
    ['save=yes', [file(), target(), field('save', 'yes')]],
    ['an empty save', [file(), target(), field('save', '')]],
    ['a repeated save', [file(), target(), field('save', 'true'), field('save', 'true')]],
    ['an unknown field', [file(), target(), field('note', 'x')]],
    ['an unknown field before the file', [field('note', 'x'), target(), file()]],
    ['a field from Object.prototype', [file(), target(), field('__proto__', 'x')]],
    ['many fields', [file(), target(), ...Array.from({ length: 50 }, () => field('n', 'x'))]],
    ['a very long value', [file(), target(), field('save', 'true'.repeat(1000))]],
    ['a targetFormat over the field limit', [file(), target('j'.repeat(1000))]],
    ['a JSON field', [file(), { ...target('"json"'), type: 'application/json' }, target()]],
  ])('400 for %s', async (_case, parts) => {
    expect(await send(formBody(parts))).toEqual(rejected(400, 'convert_invalid_request'));
  });

  it('400 for a body that is not multipart, has no boundary or is cut', async () => {
    const body = formBody([target(), file()]);

    for (const res of [
      await send('{"targetFormat":"json"}', 'application/json'),
      await send(body, 'multipart/form-data'),
      await send(body.subarray(0, body.length - 25)),
    ]) {
      expect(res).toEqual(rejected(400, 'convert_invalid_request'));
    }
  });

  it('the disk refuses → TempAreaUnavailableError, not a client error', async () => {
    inputPath = join(dir, 'missing', 'input');

    const res = await send(formBody([file(), target()]));

    expect(res).toEqual({ status: 500, body: { name: TempAreaUnavailableError.name } });
  });

  it('a large file in the wrong field over a real connection still gets the answer', async () => {
    const url = `${await app.listen({ port: 0, host: '127.0.0.1' })}/upload`;

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
      body: new Uint8Array(
        formBody([file({ name: 'other', value: Buffer.alloc(4 * 1024 * 1024) }), target()]),
      ),
      signal: AbortSignal.timeout(5000),
    });

    expect(res.status).toBe(413);
  });

  it('the client disconnects in the middle of the file → reading ends with an error', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };
    // Wrapped: a promise given to `resolve` would be waited for.
    const started = new Promise<{ outcome: Promise<unknown> }>((resolve) => {
      onRead = (outcome) => resolve({ outcome });
    });
    const socket = connect(port, '127.0.0.1');
    const body = formBody([target(), file()]);
    socket.write(
      `POST /upload HTTP/1.1\r\nHost: x\r\nContent-Type: multipart/form-data; boundary=${BOUNDARY}\r\n` +
        `Content-Length: ${body.length}\r\n\r\n`,
    );
    socket.write(body.subarray(0, body.length - 30));
    const { outcome } = await started;
    socket.destroy();

    await expect(outcome).resolves.toBeInstanceOf(HttpException);
  });
});
