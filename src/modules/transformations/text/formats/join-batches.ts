import { ConversionError } from './conversion.error';

const BATCH_ROWS = 1000;

/** Writes a table in parts: the libraries keep a whole tree in memory, too much for a million rows. */
export function joinBatches(
  rows: string[][],
  maxOutputBytes: number,
  write: (batch: string[][]) => string,
): string {
  let text = '';
  for (let i = 0; i < rows.length; i += BATCH_ROWS) {
    text += write(rows.slice(i, i + BATCH_ROWS));
    // Bytes are never fewer than characters: no need to write the rest.
    if (text.length > maxOutputBytes) {
      throw new ConversionError('result_too_large');
    }
  }
  return text;
}
