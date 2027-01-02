import { checkColumns } from './check-columns';
import { ConversionError } from './conversion.error';
import { isPlainObject } from './is-plain-object';
import { scalarToText } from './scalar-to-text';
import type { ParsedDocument, TableDocument } from './text-format.types';

/** CSV → JSON/YAML: an array of objects. fromEntries: a column `__proto__` stays an ordinary key. */
export const toRecords = (columns: string[], rows: string[][]): Record<string, string>[] =>
  rows.map((row) => Object.fromEntries(columns.map((name, i) => [name, row[i]])));

/** JSON/YAML → CSV: only an array of flat objects with the same keys. */
export function toTable(doc: ParsedDocument): TableDocument {
  if (doc.kind === 'table') {
    return doc;
  }
  if (!Array.isArray(doc.value) || !doc.value.every(isPlainObject)) {
    throw new ConversionError('unsupported_structure');
  }
  return buildTable(doc.value.map((record) => Object.entries(record)));
}

/** Pairs, not objects: an object would move a column named `1` to the front. */
export function buildTable(records: readonly [string, unknown][][]): TableDocument {
  const columns = (records[0] ?? []).map(([name]) => scalarToText(name));
  checkColumns(columns);
  const rows = records.map((pairs) => {
    const record = new Map(pairs);
    const sameKeys = pairs.length === columns.length && columns.every((name) => record.has(name));
    if (!sameKeys) {
      throw new ConversionError('unsupported_structure');
    }
    return columns.map((name) => scalarToText(record.get(name)));
  });
  return { kind: 'table', columns, rows };
}
