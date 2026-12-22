import { ConversionError } from './conversion.error';
import { decodeText } from './decode-text';
import { parseCsv } from './parse-csv';
import { parseJson } from './parse-json';
import { parseXml } from './parse-xml';
import { parseYaml } from './parse-yaml';
import { serializeCsv } from './serialize-csv';
import { serializeJson } from './serialize-json';
import { serializeXml } from './serialize-xml';
import { serializeYaml } from './serialize-yaml';
import type { ParsedDocument, TextFormat } from './text-format.types';
import { xmlValueToTable } from './xml-table';

// Relative imports in this folder: the worker thread runs it without the `@/` alias.

const PARSERS: Record<TextFormat, (text: string) => ParsedDocument> = {
  csv: parseCsv,
  json: parseJson,
  xml: parseXml,
  yaml: parseYaml,
};

const SERIALIZERS: Record<TextFormat, (doc: ParsedDocument, maxOutputBytes: number) => string> = {
  csv: serializeCsv,
  json: serializeJson,
  xml: serializeXml,
  yaml: serializeYaml,
};

/** Four parsers and four serializers through one representation instead of twelve converters. */
export function convertText(
  source: TextFormat,
  target: TextFormat,
  bytes: Buffer,
  maxOutputBytes: number,
): Buffer {
  try {
    const text = write(source, target, bytes, maxOutputBytes);
    if (Buffer.byteLength(text) > maxOutputBytes) {
      throw new ConversionError('result_too_large');
    }
    return Buffer.from(text);
  } catch (error) {
    if (error instanceof RangeError) {
      // Over 512 MB of text, or a value too long for a regular expression inside a library.
      const code =
        error.message === 'Invalid string length' ? 'result_too_large' : 'document_too_complex';
      throw new ConversionError(code);
    }
    throw error;
  }
}

function write(
  source: TextFormat,
  target: TextFormat,
  bytes: Buffer,
  maxOutputBytes: number,
): string {
  const parsed = PARSERS[source](decodeText(bytes));
  // The only pair with its own rule: a table in XML has a fixed form, unlike a table in JSON or YAML.
  const doc =
    source === 'xml' && target === 'csv' && parsed.kind === 'value'
      ? xmlValueToTable(parsed)
      : parsed;
  return SERIALIZERS[target](doc, maxOutputBytes);
}
