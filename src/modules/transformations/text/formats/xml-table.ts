import { ConversionError } from './conversion.error';
import { isPlainObject } from './is-plain-object';
import { buildTable } from './table-values';
import { XML_ATTRIBUTE_PREFIX, XML_TEXT_KEY } from './text-format.constants';
import type { TableDocument, ValueDocument } from './text-format.types';

// Course: CSV ↔ XML is <rows><row><field name="column">value</field></row></rows>.
export const ROWS = 'rows';
const ROW = 'row';
const FIELD = 'field';
const NAME = `${XML_ATTRIBUTE_PREFIX}name`;

/** The content of `<rows>`. */
export const toXmlRows = (columns: string[], rows: string[][]): Record<string, unknown> => ({
  [ROW]: rows.map((row) => ({
    [FIELD]: columns.map((name, i) => ({ [NAME]: name, [XML_TEXT_KEY]: row[i] })),
  })),
});

export function xmlValueToTable({ value }: ValueDocument): TableDocument {
  const rows = repeated(only(value, ROWS), ROW);
  return buildTable(rows.map((row) => repeated(row, FIELD).map(readField)));
}

/** The value of the only key: any other attribute, text or element would be lost in a table. */
function only(value: unknown, key: string): unknown {
  if (!isPlainObject(value) || Object.keys(value).length !== 1 || !Object.hasOwn(value, key)) {
    throw new ConversionError('unsupported_structure');
  }
  return value[key];
}

/** One element is not an array in the XML convention. */
function repeated(value: unknown, key: string): unknown[] {
  const items = only(value, key);
  return Array.isArray(items) ? items : [items];
}

function readField(field: unknown): [string, unknown] {
  if (
    !isPlainObject(field) ||
    typeof field[NAME] !== 'string' ||
    Object.keys(field).some((key) => key !== NAME && key !== XML_TEXT_KEY)
  ) {
    throw new ConversionError('unsupported_structure');
  }
  return [field[NAME], field[XML_TEXT_KEY] ?? ''];
}
