import { StreamableFile } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import type { DownloadedFile } from './download.types';

/** Called only with a file: an error answer must not carry its headers. */
export function sendStoredFile(reply: FastifyReply, file: DownloadedFile): StreamableFile {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Cache-Control', 'no-store');
  return new StreamableFile(file.stream, {
    type: file.contentType,
    disposition: `attachment; filename="converted.${file.extension}"`,
    length: file.size,
  });
}
