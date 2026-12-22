import { CsvError, type Options, parse } from 'csv-parse/sync';

import { checkColumns } from './check-columns';
import { ConversionError } from './conversion.error';
import type { TableDocument } from './text-format.types';

export function parseCsv(text: string): TableDocument {
  const [header = []] = readRecords(text, { to: 1 });
  checkColumns(header);
  // With one column a blank line is an empty value; with several it is not a record.
  const [columns, ...rows] = readRecords(text, { skip_empty_lines: header.length > 1 });
  return { kind: 'table', columns, rows };
}

/** The library itself refuses a record with another number of fields. */
function readRecords(text: string, options: Options): string[][] {
  try {
    return parse(text, {
      ...options,
      // Without the list the first line break wins, and other ones silently glue records together.
      record_delimiter: ['\r\n', '\n', '\r'],
    });
  } catch (error) {
    if (error instanceof CsvError) {
      throw new ConversionError('invalid_syntax');
    }
    throw error;
  }
}
