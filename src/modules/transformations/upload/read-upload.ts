import { type FileHandle, open } from 'node:fs/promises';
import { extname } from 'node:path';

import type { MultipartFile } from '@fastify/multipart';
import type { FastifyRequest } from 'fastify';

import { MULTIPART_LIMITS } from '@/core/http/request/multipart.constants';
import { errorCodeOf } from '@/core/logging/error-code';

import { TempAreaUnavailableError } from '../temp/temp-area-unavailable.error';
import {
  InvalidConversionRequestException,
  SourceFileTooLargeException,
  UnsupportedFormatException,
} from '../transformations.exceptions';
import type { Upload, UploadRules } from './upload.types';

const FILE_FIELD = 'file';
const TARGET_FIELD = 'targetFormat';
const SAVE_FIELD = 'save';
const DEFAULT_FIELD_SIZE = 64;
const SAVE_VALUES: ReadonlyMap<string | undefined, boolean> = new Map([
  [undefined, false],
  ['true', true],
  ['false', false],
]);

interface ReceivedFile<S> {
  /** undefined: unknown extension or a MIME type of another format; the content was skipped. */
  source: S | undefined;
  size: number;
}

/**
 * Course 4.2.0. The file goes to `inputPath` in pieces, never whole into memory. The fields may
 * come in any order, so the parameters are judged after the last part.
 */
export async function readUpload<S extends string, T extends string>(
  request: FastifyRequest,
  inputPath: string,
  rules: UploadRules<S, T>,
): Promise<Upload<S, T>> {
  const { file, fields } = await receive(request, inputPath, rules);
  const save = SAVE_VALUES.get(fields.get(SAVE_FIELD));
  const requestedTarget = fields.get(TARGET_FIELD);
  if (!file || requestedTarget === undefined || save === undefined) {
    throw new InvalidConversionRequestException();
  }
  const { source, size } = file;
  const target = rules.targets.find((format) => format === requestedTarget);
  if (!source || !target || requestedTarget === source) {
    throw new UnsupportedFormatException();
  }
  if (size > rules.maxInputBytes[source]) {
    throw new SourceFileTooLargeException();
  }
  if (size === 0) {
    throw new InvalidConversionRequestException();
  }
  const extra = new Map([...fields].filter(([name]) => rules.extraFields?.includes(name)));
  return { source, target, save, inputSize: size, extra };
}

async function receive<S extends string, T extends string>(
  request: FastifyRequest,
  inputPath: string,
  rules: UploadRules<S, T>,
): Promise<{ file: ReceivedFile<S> | undefined; fields: Map<string, string> }> {
  if (!request.isMultipart()) {
    throw new InvalidConversionRequestException();
  }
  const { maxInputBytes, extraFields = [], fieldSize = DEFAULT_FIELD_SIZE } = rules;
  const textFields: readonly string[] = [TARGET_FIELD, SAVE_FIELD, ...extraFields];
  const limits = {
    ...MULTIPART_LIMITS,
    // One byte more than allowed: enough to see that a file is over its limit.
    fileSize: Math.max(...Object.values<number>(maxInputBytes)) + 1,
    fields: textFields.length,
    parts: textFields.length + 1,
    fieldSize,
  };
  const fields = new Map<string, string>();
  let file: ReceivedFile<S> | undefined;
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
        const source = detectSource(part, rules);
        file = { source, size: 0 };
        if (source) {
          file.size = await store(part.file, inputPath, maxInputBytes[source]);
        } else {
          part.file.resume();
        }
      } else if (
        textFields.includes(part.fieldname) &&
        !fields.has(part.fieldname) &&
        typeof part.value === 'string' &&
        !part.valueTruncated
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

function detectSource<S extends string, T extends string>(
  { filename, mimetype }: MultipartFile,
  { formatByExtension, mimeTypes }: UploadRules<S, T>,
): S | undefined {
  const format = formatByExtension.get(extname(filename).toLowerCase());
  const declared = mimetype.split(';', 1)[0].trim().toLowerCase();
  return format && mimeTypes[format].includes(declared) ? format : undefined;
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
