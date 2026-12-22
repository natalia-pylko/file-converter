export const TEXT_FORMATS = ['csv', 'json', 'xml', 'yaml'] as const;

/** Nesting of arrays and objects; deeper documents are refused before any recursive code sees them. */
export const MAX_TREE_DEPTH = 100;
/** Characters of the document with every YAML alias expanded: the same bound as the course's result. */
export const MAX_TREE_VOLUME = 50 * 1024 * 1024;

/** XML → JSON/YAML convention of the course: `@attribute` and `#text`. */
export const XML_ATTRIBUTE_PREFIX = '@';
export const XML_TEXT_KEY = '#text';
