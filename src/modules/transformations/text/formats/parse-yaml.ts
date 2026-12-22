import { load, YAMLException } from 'js-yaml';

import { checkTree } from './check-tree';
import { ConversionError } from './conversion.error';
import type { ValueDocument } from './text-format.types';

// Only protects the stack of the library; the real limit is in checkTree(), the same for every format.
const PARSER_MAX_DEPTH = 1000;
/** Compared whole: other reasons quote the document. */
const TOO_DEEP = `nesting exceeded maxDepth (${PARSER_MAX_DEPTH})`;

/** The default schema is the safe one: YAML 1.2 core types, any other tag is an error. */
export function parseYaml(text: string): ValueDocument {
  const value = loadDocument(text);
  checkTree(value);
  return { kind: 'value', value };
}

function loadDocument(text: string): unknown {
  try {
    return load(text, { maxDepth: PARSER_MAX_DEPTH });
  } catch (error) {
    if (error instanceof YAMLException) {
      throw new ConversionError(
        error.reason === TOO_DEEP ? 'document_too_complex' : 'invalid_syntax',
      );
    }
    throw error;
  }
}
