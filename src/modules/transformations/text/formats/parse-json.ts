import { visit } from 'jsonc-parser';

import { checkTree } from './check-tree';
import { ConversionError } from './conversion.error';
import type { ValueDocument } from './text-format.types';

export function parseJson(text: string): ValueDocument {
  const value = parseStrict(text);
  // Before the visitor: it is recursive and would overflow the stack on a deep document.
  checkTree(value);
  refuseDuplicateKeys(text);
  return { kind: 'value', value };
}

function parseStrict(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ConversionError('invalid_syntax');
    }
    throw error;
  }
}

/** JSON.parse silently keeps the last of two equal keys. */
function refuseDuplicateKeys(text: string): void {
  const open: Set<string>[] = [];
  visit(text, {
    onObjectBegin: () => {
      open.push(new Set());
    },
    onObjectProperty: (key) => {
      const keys = open[open.length - 1];
      if (keys.has(key)) {
        throw new ConversionError('invalid_syntax');
      }
      keys.add(key);
    },
    onObjectEnd: () => {
      open.pop();
    },
  });
}
