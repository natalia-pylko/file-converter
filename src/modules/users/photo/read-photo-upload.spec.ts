import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';

import { MULTIPART_LIMITS } from '@/core/http/request/multipart.constants';

import { readPhotoUpload } from './read-photo-upload';
import { InvalidPhotoException, PhotoTooLargeException } from './user-photo.exceptions';

const BOUNDARY = 'test-boundary';

interface Part {
  name: string;
  value: Buffer | string;
  filename?: string;
  type?: string;
}

/** A multipart body by hand: the test controls every part, including the broken ones. */
const formBody = (parts: Part[]): Buffer =>
  Buffer.concat([
    ...parts.flatMap((part) => [
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${part.name}"` +
          (part.filename ? `; filename="${part.filename}"` : '') +
          '\r\n' +
          (part.type ? `Content-Type: ${part.type}\r\n` : '') +
          '\r\n',
      ),
      Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value),
      Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${BOUNDARY}--\r\n`),
  ]);

const file = (value: Buffer | string = 'image-bytes', name = 'file'): Part => ({
  name,
  value,
  filename: 'me.png',
  type: 'image/png',
});

describe('readPhotoUpload', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(multipart, { limits: MULTIPART_LIMITS, throwFileSizeLimit: true });
    app.post('/upload', async (request, reply) => {
      try {
        const upload = await readPhotoUpload(request);
        return { size: upload.bytes.length, mimetype: upload.mimetype };
      } catch (error) {
        const status = error instanceof PhotoTooLargeException ? 413 : 400;
        const reason = error instanceof InvalidPhotoException ? error.reason : 'too_large';
        return reply.code(status).send({ reason });
      }
    });
    await app.ready();
  });

  afterAll(() => app.close());

  const send = (
    payload: Buffer | string,
    contentType = `multipart/form-data; boundary=${BOUNDARY}`,
  ) =>
    app.inject({
      method: 'POST',
      url: '/upload',
      headers: { 'content-type': contentType },
      payload,
    });

  it('returns the bytes and the declared type of the one file', async () => {
    const res = await send(formBody([file('12345')]));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ size: 5, mimetype: 'image/png' });
  });

  it('accepts exactly 5 MiB', async () => {
    const res = await send(formBody([file(Buffer.alloc(5 * 1024 * 1024))]));

    expect(res.json()).toEqual({ size: 5 * 1024 * 1024, mimetype: 'image/png' });
  });

  it('413 for one byte over 5 MiB', async () => {
    const res = await send(formBody([file(Buffer.alloc(5 * 1024 * 1024 + 1))]));

    expect(res.statusCode).toBe(413);
  });

  it.each<[string, Part[]]>([
    ['no parts', []],
    ['a file in another field', [file('x', 'photo')]],
    ['a text field instead of a file', [{ name: 'file', value: 'not a file' }]],
    ['a second file', [file('a'), file('b')]],
    ['an extra field after the file', [file('a'), { name: 'note', value: 'hi' }]],
    ['an extra field before the file', [{ name: 'note', value: 'hi' }, file('a')]],
  ])('400 for %s', async (_case, parts) => {
    const res = await send(formBody(parts));

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ reason: 'multipart' });
  });

  it('400 for a JSON body', async () => {
    const res = await send('{"file":"x"}', 'application/json');

    expect(res.statusCode).toBe(400);
  });

  it('400 for a body cut before the closing boundary', async () => {
    const body = formBody([file('abc')]);
    const res = await send(body.subarray(0, body.length - 20));

    expect(res.statusCode).toBe(400);
  });

  it('400 for multipart without a boundary', async () => {
    const res = await send(formBody([file('abc')]), 'multipart/form-data');

    expect(res.statusCode).toBe(400);
  });
});

/** inject delivers the whole body at once; a real socket shows a request stalled by an unread file. */
describe('readPhotoUpload over a real connection', () => {
  let app: FastifyInstance;
  let url: string;

  beforeAll(async () => {
    app = Fastify();
    await app.register(multipart, { limits: MULTIPART_LIMITS, throwFileSizeLimit: true });
    app.post('/upload', async (request, reply) => {
      await readPhotoUpload(request).catch(() => undefined);
      return reply.code(400).send({ done: true });
    });
    url = `${await app.listen({ port: 0, host: '127.0.0.1' })}/upload`;
  });

  afterAll(() => app.close());

  it('answers when a 4 MiB file comes in the wrong field', async () => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
      body: new Uint8Array(formBody([file(Buffer.alloc(4 * 1024 * 1024), 'photo')])),
      signal: AbortSignal.timeout(5000),
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ done: true });
  });
});
