import type { FastifyRequest } from 'fastify';

import { MULTIPART_LIMITS } from '@/core/http/request/multipart.constants';

import { MAX_UPLOAD_BYTES } from './image/photo-image.constants';
import { InvalidPhotoException, PhotoTooLargeException } from './user-photo.exceptions';

export interface PhotoUpload {
  bytes: Buffer;
  /** Declared by the client; only compared with the content, never trusted. */
  mimetype: string;
}

const FIELD = 'file';
/** The core defaults, with the photo's own size limit spelled out. */
const LIMITS = { ...MULTIPART_LIMITS, fileSize: MAX_UPLOAD_BYTES };

const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;

/**
 * Course 3.1.5 §1.3.4: exactly one file in the field `file`, nothing else; reading stops after 5 MiB.
 * The file name is never read: it is not a path, a key or a log field.
 */
export async function readPhotoUpload(request: FastifyRequest): Promise<PhotoUpload> {
  if (!request.isMultipart()) {
    throw new InvalidPhotoException('multipart');
  }
  let upload: PhotoUpload | undefined;
  let invalid = false;
  try {
    for await (const part of request.parts({ limits: LIMITS })) {
      if (part.type !== 'file' || part.fieldname !== FIELD || upload) {
        invalid = true;
        // Drained, not left paused: an unread file stalls the request and holds the connection.
        if (part.type === 'file') part.file.resume();
        continue;
      }
      upload = { bytes: await part.toBuffer(), mimetype: part.mimetype };
    }
  } catch (error) {
    if (errorCode(error) === 'FST_REQ_FILE_TOO_LARGE') {
      throw new PhotoTooLargeException();
    }
    // Limits of parts/files/fields and a malformed body are the client's multipart, not ours.
    throw new InvalidPhotoException('multipart', error);
  }
  if (invalid || !upload) {
    throw new InvalidPhotoException('multipart');
  }
  return upload;
}
