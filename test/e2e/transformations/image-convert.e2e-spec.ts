import { createServer } from 'node:http';
import { AddressInfo, connect } from 'node:net';

import sharp from 'sharp';

import { ConfigService } from '@/core/config/config.service';
import { parseCorsOrigins } from '@/core/config/cors-origins';
import { ConversionPoolBusyError } from '@/modules/transformations/conversion-pool-busy.error';
import { ImageConversionProcesses } from '@/modules/transformations/image/process/image-conversion.processes';
import { TransformationsRepository } from '@/modules/transformations/transformations.repository';

import { resetRbac } from '../rbac/rbac-test-kit';
import { BOUNDARY, formBody, FormPart } from '../users/photo/photo-kit';
import { Actor, PERMISSION_DENIED, signIn } from '../users/users-kit';
import {
  ConvertApp,
  historyRows,
  imageForm,
  IMAGES_URL,
  postConvert,
  resetConvertWorld,
  startConvertApp,
  until,
} from './convert-kit';

const UUID = /^[0-9a-f-]{36}$/;
const KIB = 1024;
const SVG_NS = 'xmlns="http://www.w3.org/2000/svg"';
/** A transparent left half and a red right half. */
const SVG = Buffer.from(
  `<svg ${SVG_NS} width="40" height="20"><rect x="20" width="20" height="20" fill="#ff0000"/></svg>`,
);

describe('POST /api/images/convert, GET /api/images/convert/formats (e2e)', () => {
  let world: ConvertApp;
  let app: ConvertApp['app'];
  let actor: Actor;
  /** Every pixel is transparent, so the result is the background. */
  let png: Buffer;
  let jpeg: Buffer;
  let webp: Buffer;
  let wide: Buffer;
  let animated: Buffer;

  beforeAll(async () => {
    const image = sharp({
      create: { width: 30, height: 20, channels: 4, background: { r: 9, g: 9, b: 9, alpha: 0 } },
    });
    [png, jpeg, webp] = await Promise.all([
      image.clone().png().toBuffer(),
      image.clone().jpeg().toBuffer(),
      image.clone().webp().toBuffer(),
    ]);
    wide = await sharp({ create: { width: 4097, height: 1, channels: 3, background: '#000000' } })
      .png()
      .toBuffer();
    // acTL right after IHDR (8 signature + 25 IHDR chunk bytes).
    const actl = Buffer.from([
      0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    animated = Buffer.concat([png.subarray(0, 33), actl, png.subarray(33)]);
    world = await startConvertApp();
    app = world.app;
  });

  beforeEach(async () => {
    await resetConvertWorld(app);
    actor = await signIn(app, 'images@example.com');
    expect(actor.cookies.access_token).toEqual(expect.any(String));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    // After every outcome, this test's included.
    await until(async () => (await world.tempFiles()).length === 0);
  });

  afterAll(() => world?.close());

  const send = (parts: FormPart[], headers?: Record<string, string>) =>
    postConvert(app, parts, actor, headers, IMAGES_URL);
  const firstPixel = async (bytes: Buffer): Promise<number[]> => [
    ...(await sharp(bytes).raw().toBuffer()).subarray(0, 3),
  ];

  it.each([
    ['png', 'jpeg'],
    ['jpeg', 'png'],
    ['jpg', 'png'],
  ])('.%s → %s', async (extension, target) => {
    const input = extension === 'png' ? png : jpeg;

    const res = await send(imageForm(extension, target, input));

    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      'content-type': `image/${target}`,
      'content-disposition': `attachment; filename="converted.${target}"`,
      'content-length': String(res.rawPayload.length),
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'x-transformation-id': expect.stringMatching(UUID) as string,
      'x-save-status': 'not_requested',
    });
    expect(await sharp(res.rawPayload).metadata()).toMatchObject({
      format: target,
      width: 30,
      height: 20,
    });
    expect(await historyRows(app)).toEqual([
      expect.objectContaining({
        id: res.headers['x-transformation-id'],
        user_id: actor.id,
        type: 'image',
        source_format: extension === 'png' ? 'png' : 'jpeg',
        target_format: target,
        status: 'success',
        input_size: input.length,
        output_size: res.rawPayload.length,
        error_code: null,
      }),
    ]);
  });

  it.each([
    ['the defaults', undefined, 255],
    ['the given background', '{"background":"#000000","quality":90}', 0],
  ])('options: %s', async (_case, options, channel) => {
    const res = await send(imageForm('png', 'jpeg', png, options));

    expect(res.statusCode).toBe(200);
    for (const value of await firstPixel(res.rawPayload)) {
      expect(Math.abs(value - channel)).toBeLessThanOrEqual(2);
    }
  });

  it.each<[string, string | undefined, number, number]>([
    ['png', undefined, 40, 20],
    ['jpeg', undefined, 40, 20],
    ['png', '{"width":80}', 80, 40],
    ['jpeg', '{"height":10,"quality":50,"background":"#000000"}', 20, 10],
  ])('.svg → %s, options %s → %i×%i', async (target, options, width, height) => {
    const res = await send(imageForm('svg', target, SVG, options));

    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      'content-type': `image/${target}`,
      'content-disposition': `attachment; filename="converted.${target}"`,
      'x-content-type-options': 'nosniff',
    });
    expect(await sharp(res.rawPayload).metadata()).toMatchObject({ format: target, width, height });
    expect(await historyRows(app)).toEqual([
      expect.objectContaining({
        source_format: 'svg',
        target_format: target,
        status: 'success',
        input_size: SVG.length,
      }),
    ]);
  });

  it('save=true: pending, the row holds the key of the staged copy', async () => {
    const res = await send([...imageForm('png', 'jpeg', png), { name: 'save', value: 'true' }]);

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-save-status']).toBe('pending');
    const [row] = await historyRows(app);
    expect(row).toMatchObject({
      type: 'image',
      storage_status: 'pending',
      stored_file_key: expect.stringMatching(UUID) as string,
    });
    expect(await world.readStaged(row.stored_file_key!)).toEqual(res.rawPayload);
  });

  it('save=yes → 400, nothing is recorded or staged', async () => {
    const before = await world.stagedFiles();

    const res = await send([...imageForm('png', 'jpeg', png), { name: 'save', value: 'yes' }]);

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'convert_invalid_request' });
    expect(await historyRows(app)).toEqual([]);
    expect(await world.stagedFiles()).toEqual(before);
  });

  it('GET /api/images/convert/formats lists the directions of the course', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `${IMAGES_URL}/formats`,
      cookies: actor.cookies,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { source: 'png', target: ['jpeg'] },
      { source: 'jpeg', target: ['png'] },
      { source: 'svg', target: ['png', 'jpeg'] },
    ]);
  });

  describe('access: the file is not read', () => {
    // Not even multipart: a handler that looked at the body would answer 400.
    const broken = { method: 'POST' as const, url: IMAGES_URL, payload: { not: 'a form' } };
    const formats = { method: 'GET' as const, url: `${IMAGES_URL}/formats` };

    it('401 without a session, 403 without transformations@convert', async () => {
      await resetRbac(app);

      for (const request of [broken, formats]) {
        const anonymous = await app.inject(request);
        expect(anonymous.statusCode).toBe(401);
        expect(anonymous.json()).toMatchObject({ code: 'invalid_session' });
        const forbidden = await app.inject({ ...request, cookies: actor.cookies });
        expect(forbidden.statusCode).toBe(403);
        expect(forbidden.json()).toEqual(PERMISSION_DENIED);
      }
      expect(await historyRows(app)).toEqual([]);
    });

    it('403 csrf_rejected for a foreign Origin; a trusted one needs the CSRF header', async () => {
      const [origin] = parseCorsOrigins(app.get(ConfigService).get('CORS_ORIGINS'));
      const parts = imageForm('png', 'jpeg', png);

      for (const headers of [{ origin: 'https://evil.example.com' }, { origin }]) {
        const res = await send(parts, headers);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toMatchObject({ code: 'csrf_rejected' });
      }
      expect((await send(parts, { origin, 'x-csrf-protection': '1' })).statusCode).toBe(200);
    });
  });

  describe('rejected before the conversion: no history row', () => {
    it.each<[string, number, string, () => FormPart[]]>([
      ['SVG to SVG', 415, 'format_unsupported', () => imageForm('svg', 'svg', SVG)],
      [
        'an SVG as text/xml',
        415,
        'format_unsupported',
        () => {
          const [file, target] = imageForm('svg', 'png', SVG);
          return [{ ...file, type: 'text/xml' }, target];
        },
      ],
      [
        'an SVG over its limit',
        413,
        'file_too_large',
        () => imageForm('svg', 'png', Buffer.alloc(16 * KIB + 1, ' ')),
      ],
      [
        'an SVG width over 4096',
        400,
        'invalid_options',
        () => imageForm('svg', 'png', SVG, '{"width":5000}'),
      ],
      [
        'background of an SVG to PNG',
        400,
        'invalid_options',
        () => imageForm('svg', 'png', SVG, '{"background":"#000000"}'),
      ],
      ['a WebP', 415, 'format_unsupported', () => imageForm('webp', 'png', webp)],
      ['PNG to PNG', 415, 'format_unsupported', () => imageForm('png', 'png', png)],
      ['an unknown target', 415, 'format_unsupported', () => imageForm('png', 'svg', png)],
      [
        'a generic MIME type',
        415,
        'format_unsupported',
        () => {
          const [file, target] = imageForm('png', 'jpeg', png);
          return [{ ...file, type: 'application/octet-stream' }, target];
        },
      ],
      [
        'a PNG over its limit',
        413,
        'file_too_large',
        () => imageForm('png', 'jpeg', Buffer.alloc(64 * KIB + 1)),
      ],
      [
        'a JPEG over its own, smaller limit',
        413,
        'file_too_large',
        () => imageForm('jpeg', 'png', Buffer.alloc(32 * KIB + 1)),
      ],
      [
        'options of another target',
        400,
        'invalid_options',
        () => imageForm('jpeg', 'png', jpeg, '{"quality":85}'),
      ],
      [
        'width of a raster image',
        400,
        'invalid_options',
        () => imageForm('png', 'jpeg', png, '{"width":100}'),
      ],
      [
        'options over 1024 bytes',
        400,
        'convert_invalid_request',
        () => imageForm('png', 'jpeg', png, `{"quality":85}${' '.repeat(1024)}`),
      ],
      [
        'options sent twice',
        400,
        'convert_invalid_request',
        () => [...imageForm('png', 'jpeg', png, '{}'), { name: 'options', value: '{}' }],
      ],
    ])('%s → %i %s', async (_case, status, code, parts) => {
      const res = await send(parts());

      expect(res.statusCode).toBe(status);
      expect(res.json()).toMatchObject({ statusCode: status, code });
      expect(await historyRows(app)).toEqual([]);
    });

    it('a full queue → 503 conversion_busy', async () => {
      jest
        .spyOn(app.get(ImageConversionProcesses), 'run')
        .mockRejectedValue(new ConversionPoolBusyError());

      const res = await send(imageForm('png', 'jpeg', png));

      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: 'conversion_busy' });
      expect(await historyRows(app)).toEqual([]);
    });
  });

  it.each<[string, number, string, () => Buffer]>([
    ['a JPEG named .png', 415, 'content_mismatch', () => jpeg],
    ['a truncated PNG', 400, 'corrupted_image', () => png.subarray(0, png.length >> 1)],
    ['a PNG of 4097×1', 400, 'unsupported_dimensions', () => wide],
    ['an animated PNG', 400, 'animated_image', () => animated],
  ])('failed: %s → %i %s and an error row', async (_case, status, code, bytes) => {
    await expectFailed(imageForm('png', 'jpeg', bytes()), status, code);
  });

  it.each<[string, number, string, string]>([
    ['a PNG named .svg', 415, 'content_mismatch', 'png'],
    ['an SVG with a script', 400, 'unsafe_svg', `<svg ${SVG_NS}><script>alert(1)</script></svg>`],
    [
      'an SVG with an external image',
      400,
      'unsafe_svg',
      `<svg ${SVG_NS}><image href="http://example.com/a.png" width="1" height="1"/></svg>`,
    ],
    [
      'an SVG of 5000×10',
      400,
      'unsupported_dimensions',
      `<svg ${SVG_NS} width="5000" height="10"/>`,
    ],
  ])('failed: %s → %i %s and an error row', async (_case, status, code, text) => {
    const bytes = text === 'png' ? png : Buffer.from(text);
    await expectFailed(imageForm('svg', 'png', bytes), status, code);
  });

  it('an SVG named .png → 415 content_mismatch and an error row', async () => {
    await expectFailed(imageForm('png', 'jpeg', SVG), 415, 'content_mismatch');
  });

  it('an SVG pointing at a server → 400 unsafe_svg, the server gets no request', async () => {
    let requests = 0;
    const server = createServer((_req, res) => {
      requests += 1;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const text =
        `<svg ${SVG_NS} width="10" height="10"><image href="${url}/a.png" width="10" height="10"/>` +
        `<rect width="10" height="10" style="fill:url(${url}/p.svg#g)"/></svg>`;

      await expectFailed(imageForm('svg', 'png', Buffer.from(text)), 400, 'unsafe_svg');
      expect(requests).toBe(0);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  async function expectFailed(parts: FormPart[], status: number, code: string): Promise<void> {
    const res = await send(parts);

    expect(res.statusCode).toBe(status);
    expect(res.json()).toMatchObject({ statusCode: status, code });
    expect(res.headers).not.toHaveProperty('content-disposition');
    expect(await historyRows(app)).toEqual([
      expect.objectContaining({ type: 'image', status: 'error', error_code: code }),
    ]);
  }

  it.each(['png', 'jpeg'] as const)(
    'EXIF with orientation and GPS → upright %s without metadata',
    async (target) => {
      const source = target === 'png' ? 'jpeg' : 'png';
      const photo = sharp({ create: { width: 30, height: 20, channels: 3, background: '#336699' } })
        .withMetadata({ orientation: 6 })
        .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '1/1 2/1 3/1' } })
        .withIccProfile('srgb');
      const bytes = await (source === 'jpeg' ? photo.jpeg() : photo.png()).toBuffer();
      expect(await sharp(bytes).metadata()).toMatchObject({ orientation: 6 });

      const res = await send(imageForm(source, target, bytes));

      expect(res.statusCode).toBe(200);
      const result = await sharp(res.rawPayload).metadata();
      expect(result.format).toBe(target);
      // Orientation 6 of the JPEG turns 30×20 upright; PNG keeps its EXIF only as metadata.
      if (source === 'jpeg') expect(result).toMatchObject({ width: 20, height: 30 });
      expect(result.exif).toBeUndefined();
      expect(result.icc).toBeUndefined();
    },
  );

  it.each([
    ['png', () => imageForm('png', 'jpeg', png)],
    ['svg', () => imageForm('svg', 'png', SVG)],
  ])(
    '%s: no result in time → 504 conversion_timeout; the next request passes',
    async (_source, form) => {
      const { timeoutMs } = world.settings;
      // Less than the start of a process takes.
      world.settings.timeoutMs = 5;
      try {
        const res = await send(form());

        expect(res.statusCode).toBe(504);
        expect(res.json()).toMatchObject({ code: 'conversion_timeout' });
      } finally {
        world.settings.timeoutMs = timeoutMs;
      }
      expect(await historyRows(app)).toEqual([
        expect.objectContaining({ status: 'error', error_code: 'timeout' }),
      ]);
      expect((await send(form())).statusCode).toBe(200);
    },
  );

  it('the history is unavailable → 503 and not a byte of the result', async () => {
    jest.spyOn(app.get(TransformationsRepository), 'record').mockRejectedValue(new Error('db'));

    const res = await send(imageForm('png', 'jpeg', png));

    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'history_unavailable' });
  });

  it('the client leaves while the image is converted → no files left', async () => {
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as { port: number };
    const processes = app.get(ImageConversionProcesses);
    const run = processes.run.bind(processes) as ImageConversionProcesses['run'];
    const body = formBody(imageForm('png', 'jpeg', png));
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => undefined);
    jest.spyOn(processes, 'run').mockImplementation((job, signal) => {
      socket.destroy();
      return run(job, signal);
    });
    socket.write(
      `POST ${IMAGES_URL} HTTP/1.1\r\nHost: localhost\r\nCookie: access_token=${actor.cookies.access_token}\r\n` +
        `Content-Type: multipart/form-data; boundary=${BOUNDARY}\r\nContent-Length: ${body.length}\r\n\r\n`,
    );
    socket.write(body);

    await until(async () => (await historyRows(app)).length === 1);
    await until(async () => (await world.tempFiles()).length === 0);
  });
});
