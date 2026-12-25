import { readFile, writeFile } from 'node:fs/promises';

import sharp from 'sharp';

import { convertImage } from '../convert/convert-image';
import type { ImageSource } from '../image-format.types';
import type {
  ImageConversionJob,
  ImageConversionResult,
  WorkerMessage,
} from './image-conversion.types';

// The entry point of a separate process: one job, then the parent kills it.
// Relative imports: no `@/` alias here.

// The parent died: nobody else would stop this process. Not `process.exit()`: it waits for native work.
process.once('disconnect', () => process.kill(process.pid, 'SIGKILL'));

// Untrusted bytes reach only the decoder of the job's format; a prefix covers the file and buffer loaders.
const LOADERS: Readonly<Record<ImageSource, string>> = {
  png: 'VipsForeignLoadPng',
  jpeg: 'VipsForeignLoadJpeg',
  svg: 'VipsForeignLoadSvg',
};
sharp.block({ operation: ['VipsForeignLoad'] });

const send = (message: WorkerMessage) => process.send?.(message);

process.once('message', (job: ImageConversionJob) => {
  sharp.unblock({ operation: [LOADERS[job.source]] });
  void convertFile(job).then(send);
});
send('ready');

async function convertFile(job: ImageConversionJob): Promise<ImageConversionResult> {
  try {
    const input = await readFile(job.inputPath);
    const image = await convertImage(job.source, job.target, input, job);
    if (!image.ok) {
      return image;
    }
    const { bytes, width, height } = image;
    if (bytes.length > job.maxOutputBytes) {
      return { ok: false, code: 'result_too_large' };
    }
    await writeFile(job.outputPath, bytes);
    return { ok: true, size: bytes.length, width, height };
  } catch (error) {
    const { syscall, code, name } = Object(error) as NodeJS.ErrnoException;
    return {
      ok: false,
      code: syscall ? 'temp_area_unavailable' : 'internal_error',
      // Never the message: it may carry a path.
      // Own copy of errorCodeOrName: the shared one loads TypeORM into this process.
      errorName: code ?? name ?? typeof error,
    };
  }
}
