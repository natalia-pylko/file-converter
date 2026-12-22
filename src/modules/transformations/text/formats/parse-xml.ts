import { SaxesParser } from 'saxes';

import { checkTree } from './check-tree';
import { ConversionError } from './conversion.error';
import { XML_ATTRIBUTE_PREFIX, XML_TEXT_KEY } from './text-format.constants';
import type { ValueDocument } from './text-format.types';

/** XML has only four space characters; `\s` would also drop a no-break space, which is data. */
const NOT_XML_SPACE = /[^ \t\r\n]/;

interface OpenElement {
  name: string;
  attributes: [string, string][];
  /** Text between two tags, one entry per piece. */
  texts: string[];
  children: Map<string, unknown[]>;
}

/** Strict and without DTD: `@attribute`, `#text`, an array for repeated elements. */
export function parseXml(text: string): ValueDocument {
  // The document itself is the outer element: it ends up with exactly one child, the root.
  const top = openElement('', []);
  const open: OpenElement[] = [top];
  const current = () => open[open.length - 1];
  let piece = '';
  const endPiece = () => {
    if (piece !== '') current().texts.push(piece);
    piece = '';
  };

  const parser = new SaxesParser({ position: false });
  parser.on('error', () => {
    throw new ConversionError('invalid_syntax');
  });
  parser.on('doctype', () => {
    throw new ConversionError('unsupported_structure');
  });
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding !== undefined && encoding.toLowerCase() !== 'utf-8') {
      throw new ConversionError('invalid_encoding');
    }
  });
  parser.on('text', (chunk) => {
    piece += chunk;
  });
  parser.on('cdata', (chunk) => {
    piece += chunk;
  });
  parser.on('opentag', ({ name, attributes }) => {
    endPiece();
    open.push(openElement(name, Object.entries(attributes as Record<string, string>)));
  });
  parser.on('closetag', () => {
    endPiece();
    const element = open.pop()!;
    const siblings = current().children.get(element.name);
    if (siblings) {
      siblings.push(toValue(element));
    } else {
      current().children.set(element.name, [toValue(element)]);
    }
  });
  parser.write(text).close();

  const value = Object.fromEntries(childEntries(top));
  checkTree(value);
  return { kind: 'value', value };
}

const openElement = (name: string, attributes: [string, string][]): OpenElement => ({
  name,
  attributes,
  texts: [],
  children: new Map(),
});

function toValue({ attributes, texts, children }: OpenElement): unknown {
  // Spaces between elements are formatting; the text of a leaf is data, spaces included.
  const text = (children.size > 0 ? texts.filter((part) => NOT_XML_SPACE.test(part)) : texts).join(
    '',
  );
  if (attributes.length === 0 && children.size === 0) {
    return text;
  }
  // fromEntries defines own properties: an element `__proto__` stays data.
  return Object.fromEntries([
    ...attributes.map(([name, value]) => [`${XML_ATTRIBUTE_PREFIX}${name}`, value]),
    ...(text === '' ? [] : [[XML_TEXT_KEY, text]]),
    ...childEntries({ children }),
  ]);
}

const childEntries = ({ children }: Pick<OpenElement, 'children'>): [string, unknown][] =>
  [...children].map(([name, values]) => [name, values.length === 1 ? values[0] : values]);
