import { toRecords } from './table-values';
import type { ParsedDocument } from './text-format.types';

export const serializeJson = (doc: ParsedDocument): string =>
  JSON.stringify(doc.kind === 'table' ? toRecords(doc.columns, doc.rows) : doc.value);
