import { SaxesParser, type SaxesTagNS } from 'saxes';

import type { ImageErrorCode } from '../../converter.types';
import {
  CSS_URL,
  FORBIDDEN_CSS,
  FORBIDDEN_ELEMENTS,
  LOCAL_REFERENCE,
  SVG_NAMESPACE,
} from './svg.constants';
import type { SvgCheck, SvgRoot } from './svg.types';

/** Thrown from parser handlers to stop at the first problem. */
class Refusal extends Error {
  constructor(readonly code: ImageErrorCode) {
    super(code);
  }
}

const refuse = (code: ImageErrorCode): never => {
  throw new Refusal(code);
};

/** Course 4.2.2 §1.3.3: refuse, never clean. Values are checked after `saxes` decoded references. */
export function checkSvg(bytes: Buffer): SvgCheck {
  try {
    // `fatal`: invalid UTF-8 is refused, not replaced; the byte order mark is dropped.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ok: true, text, root: scan(text) };
  } catch (error) {
    return { ok: false, code: error instanceof Refusal ? error.code : 'corrupted_image' };
  }
}

function scan(text: string): SvgRoot {
  const parser = new SaxesParser({ xmlns: true, position: true });
  let rootStart = -1;
  let root: SvgRoot | null = null;
  // Text of each open `<style>`, checked whole on its close: `saxes` splits it at comments and CDATA.
  const styles: string[] = [];

  parser.on('error', () => refuse('corrupted_image'));
  parser.on('doctype', () => refuse('unsafe_svg'));
  parser.on('processinginstruction', () => refuse('unsafe_svg'));
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding !== undefined && encoding.toLowerCase() !== 'utf-8') {
      refuse('corrupted_image');
    }
  });
  parser.on('opentagstart', ({ name }) => {
    // `position` (UTF-16 units) is past `<name` and one or two characters (`\r\n`) after it.
    if (rootStart < 0) rootStart = text.lastIndexOf(`<${name}`, parser.position);
  });
  parser.on('opentag', (tag) => {
    if (!root) {
      if (tag.uri !== SVG_NAMESPACE || tag.local !== 'svg') refuse('content_mismatch');
      root = { attributes: attributesOf(tag), start: rootStart, end: parser.position };
    }
    checkElement(tag);
    // `closetag` comes for a self-closing tag too, so every `<style>` is pushed here.
    if (tag.local.toLowerCase() === 'style') styles.push('');
  });
  parser.on('closetag', ({ local }) => {
    if (local.toLowerCase() === 'style') checkCss(styles.pop() ?? '');
  });
  const styleText = (chunk: string) => {
    if (styles.length > 0) styles[styles.length - 1] += chunk;
  };
  parser.on('text', styleText);
  parser.on('cdata', styleText);
  parser.write(text).close();

  return root as unknown as SvgRoot;
}

function checkElement({ local, attributes }: SaxesTagNS): void {
  if (FORBIDDEN_ELEMENTS.has(local.toLowerCase())) refuse('unsafe_svg');
  for (const attribute of Object.values(attributes)) {
    const name = attribute.local.toLowerCase();
    // `xml:base` could turn a later `#id` into a link to another document.
    if (name.startsWith('on') || name === 'base') refuse('unsafe_svg');
    if (name === 'href' && !LOCAL_REFERENCE.test(attribute.value)) refuse('unsafe_svg');
    // SMIL `<set attributeName="href" to="http://…">` would change a checked link while rendering.
    if (name === 'attributename' && /(^|:)href$/i.test(attribute.value.trim()))
      refuse('unsafe_svg');
    // Editor metadata (`inkscape:export-filename="C:\…"`) is not CSS: only links are checked there.
    checkCss(attribute.value, attribute.uri === '');
  }
}

/** A presentation attribute, a `style` attribute and `<style>` text are all CSS for the renderer. */
function checkCss(value: string, isCss = true): void {
  const lower = value.toLowerCase();
  if (isCss && FORBIDDEN_CSS.some((part) => lower.includes(part))) refuse('unsafe_svg');
  const withoutLocal = value.replace(CSS_URL, (whole, _quote: string, target: string) =>
    LOCAL_REFERENCE.test(target) ? '' : whole,
  );
  if (/url\s*\(/i.test(withoutLocal)) refuse('unsafe_svg');
}

const attributesOf = ({ attributes }: SaxesTagNS): ReadonlyMap<string, string> =>
  new Map(Object.values(attributes).map(({ name, value }) => [name, value]));
