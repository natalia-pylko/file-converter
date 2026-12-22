import { dumpYaml } from './dump-yaml';
import { joinBatches } from './join-batches';
import { toRecords } from './table-values';
import type { ParsedDocument } from './text-format.types';

export function serializeYaml(doc: ParsedDocument, maxOutputBytes: number): string {
  if (doc.kind === 'value') {
    return dumpYaml(doc.value);
  }
  // Block sequences written one after another are one sequence; an empty one needs its own form.
  return (
    joinBatches(doc.rows, maxOutputBytes, (rows) => dumpYaml(toRecords(doc.columns, rows))) ||
    dumpYaml([])
  );
}
