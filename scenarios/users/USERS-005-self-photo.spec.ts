import { expect, test } from '@playwright/test';
import sharp from 'sharp';

import { login, newClient } from '../support/api';
import { newScenarioUser, registerAndActivate } from '../support/users';

const photo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#4a8' } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();

/**
 * USERS-005: a user uploads a photo (normalized to WebP, EXIF applied), replaces it, is refused an
 * SVG, then removes the photo. The old objects are removed by the cleanup worker in the background.
 * side_effects: creates one `scn-*` user in the dev DB and up to two objects in USERS_PHOTO_DIR
 * (both queued for cleanup by the end). parallel_safe: true.
 */
test('USERS-005: upload, replace, reject SVG and clear the own photo', async ({ playwright }) => {
  const member = await newClient(playwright);

  try {
    const user = newScenarioUser();
    const { id } = await registerAndActivate(member, user);
    await login(member, user);
    const upload = async (buffer: Buffer, mimeType = 'image/jpeg') =>
      member.put(`/users/${id}/photo`, {
        multipart: { file: { name: 'me.jpg', mimeType, buffer } },
      });

    await test.step('upload: 200 with photoUrl; the photo is a WebP turned by EXIF', async () => {
      const res = await upload(await photo(1600, 1200));
      expect(res.status()).toBe(200);
      expect((await res.json()).photoUrl).toMatch(new RegExp(`/users/${id}/photo\\?v=\\d+$`));

      const image = await member.get(`/users/${id}/photo`);
      expect(image.headers()['content-type']).toBe('image/webp');
      const meta = await sharp(await image.body()).metadata();
      expect(meta).toMatchObject({ format: 'webp', width: 768, height: 1024 });
      expect(meta.exif).toBeUndefined();
    });

    await test.step('replace: 200, a new photo', async () => {
      const res = await upload(await photo(300, 300));
      expect(res.status()).toBe(200);
      const meta = await sharp(await (await member.get(`/users/${id}/photo`)).body()).metadata();
      expect(meta).toMatchObject({ width: 300, height: 300 });
    });

    await test.step('an SVG is refused: 415', async () => {
      const res = await upload(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        'image/svg+xml',
      );
      expect(res.status()).toBe(415);
    });

    await test.step('clear: 204, the profile has no photo', async () => {
      expect((await member.delete(`/users/${id}/photo`)).status()).toBe(204);
      expect((await (await member.get(`/users/${id}`)).json()).photoUrl).toBeNull();
    });
  } finally {
    await member.dispose();
  }
});
