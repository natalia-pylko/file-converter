import { readFileSync, writeFileSync } from 'node:fs';

import { ConversionError } from '../formats/conversion.error';
import { convertText } from '../formats/convert-text';
import type { TextConversionJob, TextConversionResult } from './text-conversion.types';

// Runs in its own thread, so blocking calls are fine. Relative imports: no `@/` alias here.

export default function convertFile(job: TextConversionJob): TextConversionResult {
  try {
    const input = readFileSync(job.inputPath);
    const output = convertText(job.source, job.target, input, job.maxOutputBytes);
    writeFileSync(job.outputPath, output);
    return { ok: true, size: output.length };
  } catch (error) {
    if (error instanceof ConversionError) {
      return { ok: false, code: error.code };
    }
    // Only the class: a library or system message may carry the document or a path.
    const errorName = error instanceof Error ? error.name : typeof error;
    const isDiskError = error instanceof Error && 'syscall' in error;
    return { ok: false, code: isDiskError ? 'temp_area_unavailable' : 'internal_error', errorName };
  }
}
