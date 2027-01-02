import type { TextFormat } from './formats/text-format.types';

/** What the client gets for each target format. */
export const TEXT_OUTPUTS: Readonly<
  Record<TextFormat, { contentType: string; extension: string }>
> = {
  csv: { contentType: 'text/csv; charset=utf-8', extension: 'csv' },
  json: { contentType: 'application/json; charset=utf-8', extension: 'json' },
  xml: { contentType: 'application/xml; charset=utf-8', extension: 'xml' },
  yaml: { contentType: 'application/yaml; charset=utf-8', extension: 'yaml' },
};
