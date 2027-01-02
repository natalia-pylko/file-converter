import { StreamableFile } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import type { FinishedTransformation } from './transformations.types';

/** Called only with a result: an error answer must not carry the headers of a file. */
export function sendConvertedFile(
  reply: FastifyReply,
  result: FinishedTransformation,
): StreamableFile {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Cache-Control', 'no-store');
  reply.header('X-Transformation-Id', result.id);
  // `save` is accepted and checked, but there is no storage before feature 12.
  reply.header('X-Save-Status', 'not_requested');
  return new StreamableFile(result.stream, {
    type: result.contentType,
    disposition: `attachment; filename="converted.${result.extension}"`,
    length: result.size,
  });
}
