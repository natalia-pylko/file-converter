import { ConversionError } from './conversion.error';

/** Course: column names are not empty and do not repeat. */
export function checkColumns(columns: readonly string[]): void {
  const named = columns.length > 0 && columns.every((name) => name.trim() !== '');
  if (!named || new Set(columns).size !== columns.length) {
    throw new ConversionError('unsupported_structure');
  }
}
