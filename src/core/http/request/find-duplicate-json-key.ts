/**
 * First key that repeats inside one JSON object, or null. `JSON.parse` silently keeps the last
 * value, so `{"a":1,"a":2}` would pass validation as `{"a":2}`. Invalid JSON gives null: the
 * standard parser reports the syntax error.
 */
export function findDuplicateJsonKey(text: string): string | null {
  // One entry per open object or array; a set is made only when an object gets its first key.
  const stack: (Set<string> | null | 'object')[] = [];
  let i = 0;

  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      const end = endOfString(text, i);
      if (end < 0) {
        return null;
      }
      let scope = stack[stack.length - 1];
      if (scope && isKeyPosition(text, end + 1)) {
        if (scope === 'object') {
          scope = new Set();
          stack[stack.length - 1] = scope;
        }
        const key = decodeString(text.slice(i, end + 1));
        if (key === null) {
          return null;
        }
        if (scope.has(key)) {
          return key;
        }
        scope.add(key);
      }
      i = end + 1;
      continue;
    }
    if (char === '{') {
      stack.push('object');
    } else if (char === '[') {
      stack.push(null);
    } else if (char === '}' || char === ']') {
      stack.pop();
    }
    i += 1;
  }
  return null;
}

/** Index of the closing quote of the string that opens at `start`, or -1. */
function endOfString(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] === '"') {
      return i;
    }
    i += 1;
  }
  return -1;
}

/** A string is a key when the next non-space character is a colon. */
function isKeyPosition(text: string, from: number): boolean {
  let i = from;
  while (i < text.length && /\s/.test(text[i])) {
    i += 1;
  }
  return text[i] === ':';
}

/** `"a"` and `"\u0061"` are the same key, so keys are compared decoded. */
function decodeString(literal: string): string | null {
  try {
    return JSON.parse(literal) as string;
  } catch {
    return null;
  }
}
