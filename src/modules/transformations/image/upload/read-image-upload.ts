import type { FastifyRequest } from 'fastify';

import type { ReceivedInput } from '../../transformations.types';
import { readUpload } from '../../upload/read-upload';
import { IMAGE_TARGETS } from '../image-format.constants';
import type { ImageTransformationsSettings } from '../image-transformations.settings';
import { parseImageOptions } from '../options/parse-image-options';
import {
  FORMAT_BY_EXTENSION,
  MAX_OPTIONS_BYTES,
  MIME_TYPES,
  OPTIONS_FIELD,
} from './image-upload.constants';

/** Course 4.2.2 §1.3: the shared upload reader with the rules of images and their options. */
export async function readImageUpload(
  request: FastifyRequest,
  inputPath: string,
  { maxInputBytes }: Pick<ImageTransformationsSettings, 'maxInputBytes'>,
): Promise<ReceivedInput> {
  const { source, target, save, inputSize, extra } = await readUpload(request, inputPath, {
    formatByExtension: FORMAT_BY_EXTENSION,
    mimeTypes: MIME_TYPES,
    targets: IMAGE_TARGETS,
    maxInputBytes,
    extraFields: [OPTIONS_FIELD],
    fieldSize: MAX_OPTIONS_BYTES,
  });
  return {
    source,
    target,
    save,
    inputSize,
    options: parseImageOptions(extra.get(OPTIONS_FIELD), source, target),
  };
}
