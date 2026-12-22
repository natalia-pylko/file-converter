import { stringify } from 'csv-stringify/sync';

import { toTable } from './table-values';
import type { ParsedDocument } from './text-format.types';

export function serializeCsv(doc: ParsedDocument): string {
  const { columns, rows } = toTable(doc);
  // A lone empty value would be a blank line, which many readers skip: it is written as "".
  return stringify([columns, ...rows], { quoted_empty: columns.length === 1 });
}
