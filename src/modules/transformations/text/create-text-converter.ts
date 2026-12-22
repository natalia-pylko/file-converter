import type { Converter } from '../converter.types';
import { TransformationType } from '../transformation-type.enum';
import type { TextFormat } from './formats/text-format.types';
import type { TextConversionPool } from './pool/text-conversion.pool';
import { TEXT_OUTPUTS } from './text-output.constants';

export const createTextConverter = (
  source: TextFormat,
  target: TextFormat,
  pool: TextConversionPool,
  maxOutputBytes: number,
): Converter => ({
  type: TransformationType.File,
  source,
  target,
  convert: async ({ inputPath, outputPath, signal }) => {
    const job = { source, target, inputPath, outputPath, maxOutputBytes };
    const result = await pool.run(job, signal);
    return result.ok
      ? { ok: true, size: result.size, ...TEXT_OUTPUTS[target] }
      : { ok: false, code: result.code };
  },
});
