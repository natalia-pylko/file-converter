import type { Converter } from '../converter.types';
import { TransformationType } from '../transformation-type.enum';
import { precheckImage } from './convert/precheck-image';
import { DEFAULT_BACKGROUND, DEFAULT_QUALITY, IMAGE_OUTPUTS } from './image-format.constants';
import type { ImageOptions, ImageSource, ImageTarget } from './image-format.types';
import type { ImageConversionProcesses } from './process/image-conversion.processes';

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
    const refused = await precheckImage(inputPath, source);
    if (refused) {
      return { ok: false, code: refused };
    }
    // Checked for this pair by `parseImageOptions` at the route.
    const { quality = DEFAULT_QUALITY, background = DEFAULT_BACKGROUND } = options as ImageOptions;
    const job = { source, target, inputPath, outputPath, maxOutputBytes, quality, background };
    const result = await processes.run(job, signal);
    if (!result.ok) {
      return { ok: false, code: result.code };
    }
    const { size, width, height } = result;
    return { ok: true, size, width, height, ...IMAGE_OUTPUTS[target] };
  },
});
