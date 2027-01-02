import type { FastifyRequest } from 'fastify';

import { readUpload } from '../../upload/read-upload';
import { TEXT_FORMATS } from '../formats/text-format.constants';
import type { TextTransformationsSettings } from '../text-transformations.settings';
import { FORMAT_BY_EXTENSION, MIME_TYPES } from './text-upload.constants';
import type { TextUpload } from './text-upload.types';

/** Course 4.2.1 §1.3.1: the shared upload reader with the rules of text files. */
export async function readTextUpload(
  request: FastifyRequest,
  inputPath: string,
  { maxInputBytes }: Pick<TextTransformationsSettings, 'maxInputBytes'>,
): Promise<TextUpload> {
  const { source, target, save, inputSize } = await readUpload(request, inputPath, {
    formatByExtension: FORMAT_BY_EXTENSION,
    mimeTypes: MIME_TYPES,
    targets: TEXT_FORMATS,
    maxInputBytes,
  });
  return { source, target, save, inputSize };
}
