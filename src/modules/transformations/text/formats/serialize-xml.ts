import Builder from 'fast-xml-builder';

import { ConversionError } from './conversion.error';
import { isPlainObject } from './is-plain-object';
import { joinBatches } from './join-batches';
import { scalarToText } from './scalar-to-text';
import { XML_ATTRIBUTE_PREFIX, XML_TEXT_KEY } from './text-format.constants';
import type { ParsedDocument, TableDocument } from './text-format.types';
import { ROWS, toXmlRows } from './xml-table';

const DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';

// XML 1.0, productions [4] and [4a] (names) and [2] (characters).
const NAME_START =
  ':A-Z_a-z\\u{C0}-\\u{D6}\\u{D8}-\\u{F6}\\u{F8}-\\u{2FF}\\u{370}-\\u{37D}\\u{37F}-\\u{1FFF}' +
  '\\u{200C}-\\u{200D}\\u{2070}-\\u{218F}\\u{2C00}-\\u{2FEF}\\u{3001}-\\u{D7FF}\\u{F900}-\\u{FDCF}' +
  '\\u{FDF0}-\\u{FFFD}\\u{10000}-\\u{EFFFF}';
const NAME = new RegExp(
  `^[${NAME_START}][\\u{300}-\\u{36F}${NAME_START}\\-.0-9\\u{203F}-\\u{2040}\\u{B7}]*$`,
  'u',
);
const FORBIDDEN_CHARACTER = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u;
/** A reader turns these into spaces inside an attribute. */
const LOST_IN_ATTRIBUTE = /[\t\n\r]/;

const builder = new Builder({
  ignoreAttributes: false,
  attributeNamePrefix: XML_ATTRIBUTE_PREFIX,
  textNodeName: XML_TEXT_KEY,
  suppressBooleanAttributes: false,
  suppressEmptyNode: true,
  // Indentation would become part of the text of mixed elements.
  format: false,
});

export function serializeXml(doc: ParsedDocument, maxOutputBytes: number): string {
  const body = doc.kind === 'table' ? buildTable(doc, maxOutputBytes) : buildValue(doc.value);
  // A raw carriage return is only ever data here, and a reader would turn it into a line feed.
  return `${DECLARATION}\n${body.replaceAll('\r', '&#13;')}\n`;
}

function buildTable({ columns, rows }: TableDocument, maxOutputBytes: number): string {
  const content = joinBatches(rows, maxOutputBytes, (batch) =>
    builder.build(toElement(toXmlRows(columns, batch))),
  );
  return content === '' ? `<${ROWS}/>` : `<${ROWS}>${content}</${ROWS}>`;
}

function buildValue(value: unknown): string {
  const roots = isPlainObject(value) ? Object.entries(value) : [];
  if (roots.length !== 1 || !(isPlainObject(roots[0][1]) || isScalar(roots[0][1]))) {
    throw new ConversionError('unsupported_structure');
  }
  const [name, content] = roots[0];
  checkName(name);
  return builder.build(Object.fromEntries([[name, toElement(content)]]));
}

const isScalar = (value: unknown): boolean => typeof value !== 'object' || value === null;

/** The builder checks neither names nor characters and moves null: it gets only checked strings. */
function toElement(value: unknown): unknown {
  if (!isPlainObject(value)) {
    return toXmlText(value);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (key === XML_TEXT_KEY) {
        return [key, toXmlText(item)];
      }
      if (key.startsWith(XML_ATTRIBUTE_PREFIX)) {
        checkName(key.slice(XML_ATTRIBUTE_PREFIX.length));
        return [key, toAttribute(item)];
      }
      checkName(key);
      return [key, Array.isArray(item) ? item.map(toElement) : toElement(item)];
    }),
  );
}

function checkName(name: string): void {
  if (!NAME.test(name)) {
    throw new ConversionError('unsupported_structure');
  }
}

function toXmlText(value: unknown): string {
  const text = scalarToText(value);
  if (FORBIDDEN_CHARACTER.test(text)) {
    throw new ConversionError('unsupported_structure');
  }
  return text;
}

function toAttribute(value: unknown): string {
  const text = toXmlText(value);
  if (LOST_IN_ATTRIBUTE.test(text)) {
    throw new ConversionError('unsupported_structure');
  }
  return text;
}
