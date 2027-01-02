import { type FileHandle, open } from 'node:fs/promises';
import { extname } from 'node:path';

import type { MultipartFile } from '@fastify/multipart';
import type { FastifyRequest } from 'fastify';

import { MULTIPART_LIMITS } from '@/core/http/request/multipart.constants';
import { errorCodeOf } from '@/core/logging/error-code';

import { TempAreaUnavailableError } from '../../temp/temp-area-unavailable.error';
import {
  InvalidConversionRequestException,
  SourceFileTooLargeException,
  UnsupportedFormatException,
} from '../../transformations.exceptions';
import { TEXT_FORMATS } from '../formats/text-format.constants';
import type { TextFormat } from '../formats/text-format.types';
import type { TextTransformationsSettings } from '../text-transformations.settings';
import { FORMAT_BY_EXTENSION, MIME_TYPES } from './text-upload.constants';
import type { TextUpload } from './text-upload.types';

type InputLimits = TextTransformationsSettings['maxInputBytes'];

const FILE_FIELD = 'file';
const TARGET_FIELD = 'targetFormat';
const SAVE_FIELD = 'save';
const TEXT_FIELDS: readonly string[] = [TARGET_FIELD, SAVE_FIELD];
const SAVE_VALUES: ReadonlyMap<string | undefined, boolean> = new Map([
  [undefined, false],
  ['true', true],
  ['false', false],
]);

interface ReceivedFile {
  /** undefined: unknown extension or a MIME type of another format; the content was skipped. */
  source: TextFormat | undefined;
  size: number;
}

/**
 * Course 4.2.1 §1.3.1. The file goes to `inputPath` in pieces, never whole into memory. The fields may
 * come in any order, so the parameters are judged after the last part.
 */
export async function readTextUpload(
  request: FastifyRequest,
  inputPath: string,
  settings: Pick<TextTransformationsSettings, 'maxInputBytes'>,
): Promise<TextUpload> {
  const { file, fields } = await receive(request, inputPath, settings.maxInputBytes);
  const save = SAVE_VALUES.get(fields.get(SAVE_FIELD));
  const requestedTarget = fields.get(TARGET_FIELD);
  if (!file || requestedTarget === undefined || save === undefined) {
    throw new InvalidConversionRequestException();
  }
  const { source, size } = file;
  const target = TEXT_FORMATS.find((format) => format === requestedTarget);
  if (!source || !target || target === source) {
    throw new UnsupportedFormatException();
  }
  if (size > settings.maxInputBytes[source]) {
    throw new SourceFileTooLargeException();
  }
  if (size === 0) {
    throw new InvalidConversionRequestException();
  }
  return { source, target, save, inputSize: size };
}

async function receive(
  request: FastifyRequest,
  inputPath: string,
  maxInputBytes: InputLimits,
): Promise<{ file: ReceivedFile | undefined; fields: Map<string, string> }> {
  if (!request.isMultipart()) {
    throw new InvalidConversionRequestException();
  }
  // One byte more than allowed: enough to see that a file is over its limit.
  const fileSize = Math.max(...Object.values(maxInputBytes)) + 1;
  const limits = { ...MULTIPART_LIMITS, fileSize, fields: 2, parts: 3, fieldSize: 64 };
  const fields = new Map<string, string>();
  let file: ReceivedFile | undefined;
  let invalid = false;
  try {
    for await (const part of request.parts({ limits })) {
      if (part.type === 'file') {
        if (part.fieldname !== FILE_FIELD || file) {
          invalid = true;
          // Drained, not left paused: an unread file stalls the request.
          part.file.resume();
          continue;
        }
        const source = detectSource(part);
        file = { source, size: 0 };
        if (source) {
          file.size = await store(part.file, inputPath, maxInputBytes[source]);
        } else {
          part.file.resume();
        }
      } else if (
        TEXT_FIELDS.includes(part.fieldname) &&
        !fields.has(part.fieldname) &&
        typeof part.value === 'string'
      ) {
        fields.set(part.fieldname, part.value);
      } else {
        invalid = true;
      }
    }
  } catch (error) {
    if (error instanceof TempAreaUnavailableError) {
      throw error;
    }
    if (errorCodeOf(error) === 'FST_REQ_FILE_TOO_LARGE') {
      throw new SourceFileTooLargeException();
    }
    // Other limits, a malformed or an interrupted body: the client's multipart, not ours.
    throw new InvalidConversionRequestException(error);
  }
  if (invalid) {
    throw new InvalidConversionRequestException();
  }
  return { file, fields };
}

function detectSource({ filename, mimetype }: MultipartFile): TextFormat | undefined {
  const format = FORMAT_BY_EXTENSION.get(extname(filename).toLowerCase());
  const declared = mimetype.split(';', 1)[0].trim().toLowerCase();
  return format && MIME_TYPES[format].includes(declared) ? format : undefined;
}

/** Returns the size received; nothing past the limit is written, but the stream is read to its end. */
async function store(
  stream: AsyncIterable<Buffer>,
  path: string,
  maxBytes: number,
): Promise<number> {
  let handle: FileHandle | undefined;
  let diskError: TempAreaUnavailableError | undefined;
  const onDisk = async (action: () => Promise<unknown> | undefined) => {
    if (diskError) return;
    try {
      await action();
    } catch (error) {
      diskError = new TempAreaUnavailableError(errorCodeOf(error) ?? 'unknown');
    }
  };

  let size = 0;
  try {
    await onDisk(async () => {
      handle = await open(path, 'wx', 0o600);
    });
    for await (const chunk of stream) {
      size += chunk.length;
      if (size <= maxBytes) {
        await onDisk(() => handle?.writeFile(chunk));
      }
    }
  } finally {
    // Not through onDisk: after a failed write the file must be closed all the same.
    await handle?.close().catch(() => undefined);
  }
  if (diskError) {
    throw diskError;
  }
  return size;
}
