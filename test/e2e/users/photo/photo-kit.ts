import { NestFastifyApplication } from '@nestjs/platform-fastify';
import sharp from 'sharp';
import { DataSource } from 'typeorm';

import { Actor } from '../users-kit';

/** Helpers of the photo e2e files: multipart bodies built by hand and real images made by sharp. */

export const BOUNDARY = 'e2e-photo-boundary';

export interface FormPart {
  name: string;
  value: Buffer | string;
  filename?: string;
  type?: string;
}

export const formBody = (parts: FormPart[]): Buffer =>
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

/** A file part with a recognisable client file name, so tests can prove it never reaches logs or keys. */
export const filePart = (bytes: Buffer, type = 'image/jpeg', name = 'file'): FormPart => ({
  name,
  value: bytes,
  filename: 'holiday-secret-name.jpg',
  type,
});

export const jpeg = (width = 1600, height = 1200): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#4a8' } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Copyright: 'gps-secret-exif' } } })
    .toBuffer();

export const putPhoto = (
  app: NestFastifyApplication,
  id: string,
  parts: FormPart[],
  actor?: Actor,
  headers: Record<string, string> = {},
) =>
  app.inject({
    method: 'PUT',
    url: `/users/${id}/photo`,
    cookies: actor?.cookies,
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}`, ...headers },
    payload: formBody(parts),
  });

export const photoKeyOf = async (
  app: NestFastifyApplication,
  id: string,
): Promise<string | null> => {
  const [row] = await app
    .get(DataSource)
    .query<{ photo_key: string | null }[]>('SELECT photo_key FROM users WHERE id = $1', [id]);
  return row.photo_key;
};

export const cleanupJobs = (app: NestFastifyApplication) =>
  app
    .get(DataSource)
    .query<
      { object_key: string; reason: string; status: string }[]
    >('SELECT object_key, reason, status FROM storage_cleanup_jobs ORDER BY created_at');

export const cleanupJobOwners = (app: NestFastifyApplication) =>
  app
    .get(DataSource)
    .query<
      { object_key: string; reason: string; user_id: string | null }[]
    >('SELECT object_key, reason, user_id FROM storage_cleanup_jobs ORDER BY created_at');
