import type { ConversionErrorCode } from '../../converter.types';
import type { ImageEncoding, ImageSource, ImageTarget } from '../image-format.types';

/** Sent to the process: plain data only. */
export interface ImageConversionJob extends ImageEncoding {
  source: ImageSource;
  target: ImageTarget;
  inputPath: string;
  outputPath: string;
  maxOutputBytes: number;
}

/** `errorName`: a system code or a class, for the log; never a message. */
export type ImageConversionResult =
  | { ok: true; size: number; width: number; height: number }
  | { ok: false; code: ConversionErrorCode; errorName?: string };

/** `ready`: the libraries are loaded, the job may be sent. */
export type WorkerMessage = 'ready' | ImageConversionResult;
