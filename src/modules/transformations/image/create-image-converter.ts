import type { Converter } from '../converter.types';
import { TransformationType } from '../transformation-type.enum';
import { precheckImage } from './convert/precheck-image';
import { DEFAULT_BACKGROUND, DEFAULT_QUALITY, IMAGE_OUTPUTS } from './image-format.constants';
import type { ImageOptions, ImageSource, ImageTarget } from './image-format.types';
import type { ImageConversionProcesses } from './process/image-conversion.processes';
import type { ImageConversionJob } from './process/image-conversion.types';

export const createImageConverter = (
  source: ImageSource,
  target: ImageTarget,
  processes: ImageConversionProcesses,
  maxOutputBytes: number,
): Converter => ({
  type: TransformationType.Image,
  source,
  target,
  convert: async ({ inputPath, outputPath, signal, options = {} }) => {
    // A wrong or animated file takes no process slot; the history still gets its `error` row.
    // SVG is text: parsing it here would block the event loop for seconds (§3), the process checks it.
    const refused = source === 'svg' ? null : await precheckImage(inputPath, source);
    if (refused) {
      return { ok: false, code: refused };
    }
    // Checked for this pair by `parseImageOptions` at the route.
    const opts = options as ImageOptions;
    const job: ImageConversionJob = {
      source,
      target,
      inputPath,
      outputPath,
      maxOutputBytes,
      quality: opts.quality ?? DEFAULT_QUALITY,
      background: opts.background ?? DEFAULT_BACKGROUND,
      width: opts.width,
      height: opts.height,
    };
    const result = await processes.run(job, signal);
    if (!result.ok) {
      return { ok: false, code: result.code };
    }
    const { size, width, height } = result;
    return { ok: true, size, width, height, ...IMAGE_OUTPUTS[target] };
  },
});
