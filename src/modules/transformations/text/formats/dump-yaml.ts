import { randomUUID } from 'node:crypto';

import { dump } from 'js-yaml';

import { isPlainObject } from './is-plain-object';

/** The style checks of js-yaml are regular expressions that overflow the stack at a few million characters. */
const LONG_STRING = 100_000;

/** Long strings are replaced by marks while the library writes, then put back as JSON strings: valid YAML. */
export function dumpYaml(value: unknown): string {
  const long: string[] = [];
  const mark = `long${randomUUID().replaceAll('-', '')}`;

  const hide = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return node.length > LONG_STRING ? `${mark}n${long.push(node) - 1}e` : node;
    }
    // In place: the document belongs to this conversion, and a copy would double its memory.
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) node[i] = hide(node[i]);
    } else if (isPlainObject(node)) {
      for (const [key, item] of Object.entries(node)) {
        const hidden = hide(item);
        if (hidden !== item) node[key] = hidden;
      }
    }
    return node;
  };

  const text = dump(hide(value));
  return long.length === 0
    ? text
    : text.replace(new RegExp(`${mark}n(\\d+)e`, 'g'), (_match, index: string) =>
        JSON.stringify(long[Number(index)]),
      );
}
