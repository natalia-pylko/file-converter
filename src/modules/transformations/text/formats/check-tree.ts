import { ConversionError } from './conversion.error';
import { MAX_TREE_DEPTH, MAX_TREE_VOLUME } from './text-format.constants';

/**
 * Bounds a parsed document before anything recursive writes it. A shared YAML node is counted at every
 * use, so an alias bomb and a cycle stop here.
 */
export function checkTree(value: unknown): void {
  let volume = 0;

  const add = (size: number) => {
    volume += size;
    if (volume > MAX_TREE_VOLUME) {
      throw new ConversionError('document_too_complex');
    }
  };

  const visit = (node: unknown, depth: number): void => {
    // At least 1 for any node: a bomb of empty strings has no characters at all.
    add(1);
    if (typeof node === 'string') {
      add(node.length);
      return;
    }
    if (typeof node === 'number') {
      // Already rounded by the parser: writing it would silently change the value.
      if (!Number.isFinite(node) || (Number.isInteger(node) && !Number.isSafeInteger(node))) {
        throw new ConversionError('unsupported_structure');
      }
      return;
    }
    if (typeof node !== 'object' || node === null) {
      return;
    }
    if (depth >= MAX_TREE_DEPTH) {
      throw new ConversionError('document_too_complex');
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    for (const [key, item] of Object.entries(node)) {
      add(key.length);
      visit(item, depth + 1);
    }
  };

  visit(value, 0);
}
