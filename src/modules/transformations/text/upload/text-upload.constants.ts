import type { TextFormat } from '../formats/text-format.types';

/** The extension declares the source format; the parser then proves it. */
export const FORMAT_BY_EXTENSION: ReadonlyMap<string, TextFormat> = new Map([
  ['.csv', 'csv'],
  ['.json', 'json'],
  ['.xml', 'xml'],
  ['.yaml', 'yaml'],
  ['.yml', 'yaml'],
]);

/** Browsers send these for files they do not know, YAML above all. */
const GENERIC_MIME_TYPES = ['text/plain', 'application/octet-stream'];

export const MIME_TYPES: Readonly<Record<TextFormat, readonly string[]>> = {
  // vnd.ms-excel: Windows with Excel installed declares .csv this way.
  csv: ['text/csv', 'application/csv', 'application/vnd.ms-excel', ...GENERIC_MIME_TYPES],
  json: ['application/json', 'text/json', ...GENERIC_MIME_TYPES],
  xml: ['application/xml', 'text/xml', ...GENERIC_MIME_TYPES],
  yaml: [
    'application/yaml',
    'application/x-yaml',
    'text/yaml',
    'text/x-yaml',
    'text/vnd.yaml',
    ...GENERIC_MIME_TYPES,
  ],
};
