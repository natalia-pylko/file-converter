import { expect, test } from '@playwright/test';
import sharp from 'sharp';

import { login, newClient } from '../support/api';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * TRANSFORM-002: a new user (default role) sees the image directions, converts a transparent PNG to
 * JPEG and back to PNG, and gets safe errors for wrong options and for a file of another format.
 * side_effects: creates one `scn-*` user and three rows of `transformations` in the dev DB; no files stay.
 * parallel_safe: true.
 */
test('TRANSFORM-002: convert an image there and back, refuse wrong ones', async ({
  playwright,
}) => {
  const member = await newClient(playwright);

  try {
    const user = newScenarioUser();
    await registerAndActivate(member, user);
    await login(member, user);
    const convert = (type: string, buffer: Buffer, targetFormat: string, options?: string) =>
      member.post('/api/images/convert', {
        multipart: {
          file: { name: `picture.${type}`, mimeType: `image/${type}`, buffer },
          targetFormat,
          ...(options !== undefined && { options }),
        },
      });
    const png = await sharp({
      create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    let jpeg: Buffer = Buffer.alloc(0);

    await test.step('the list: PNG to JPEG and JPEG to PNG', async () => {
      const res = await member.get('/api/images/convert/formats');
      expect(res.status()).toBe(200);
      expect(await res.json()).toEqual([
        { source: 'png', target: ['jpeg'] },
        { source: 'jpeg', target: ['png'] },
      ]);
    });

    await test.step('PNG → JPEG: 200, a file, transparent pixels are red', async () => {
      const res = await convert('png', png, 'jpeg', '{"quality":90,"background":"#ff0000"}');
      expect(res.status()).toBe(200);
      expect(res.headers()['content-disposition']).toBe('attachment; filename="converted.jpeg"');
      jpeg = await res.body();
      expect(await sharp(jpeg).metadata()).toMatchObject({ format: 'jpeg', width: 40, height: 30 });
      const [red, green] = await sharp(jpeg).raw().toBuffer();
      expect(red).toBeGreaterThan(250);
      expect(green).toBeLessThan(5);
    });

    await test.step('JPEG → PNG: the same size', async () => {
      const res = await convert('jpeg', jpeg, 'png');
      expect(res.status()).toBe(200);
      expect(await sharp(await res.body()).metadata()).toMatchObject({
        format: 'png',
        width: 40,
        height: 30,
      });
    });

    await test.step('quality for PNG: 400', async () => {
      const res = await convert('jpeg', jpeg, 'png', '{"quality":90}');
      expect(res.status()).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'invalid_options' });
    });

    await test.step('a JPEG named .png: 415', async () => {
      const res = await convert('png', jpeg, 'jpeg');
      expect(res.status()).toBe(415);
      expect(await res.json()).toMatchObject({ code: 'content_mismatch' });
    });
  } finally {
    await member.dispose();
  }
});
