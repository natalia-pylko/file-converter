import type { SvgRoot, SvgSize } from './svg.types';

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\t': '&#9;',
  '\n': '&#10;',
  '\r': '&#13;',
};
const escape = (value: string) => value.replace(/[&<>"\t\n\r]/g, (char) => ESCAPES[char]);

/**
 * librsvg cannot be told the size (prototype 23.12), so the root says it: the start tag is rebuilt
 * with the final `width`/`height`, and a `viewBox` of the intrinsic size when there was none.
 */
export function setSvgSize(
  text: string,
  { attributes, start, end }: SvgRoot,
  size: SvgSize,
  intrinsic: SvgSize | null,
): Buffer {
  const original = text.slice(start, end);
  const name = /^<([^\s/>]+)/.exec(original)?.[1] ?? 'svg';
  const kept = [...attributes].filter(([key]) => key !== 'width' && key !== 'height');
  const viewBox =
    !attributes.has('viewBox') && intrinsic
      ? [['viewBox', `0 0 ${intrinsic.width} ${intrinsic.height}`] as const]
      : [];
  const all = [...kept, ['width', String(size.width)], ['height', String(size.height)], ...viewBox];
  const tag = `<${name}${all.map(([key, value]) => ` ${key}="${escape(value)}"`).join('')}${
    original.endsWith('/>') ? '/>' : '>'
  }`;
  return Buffer.from(text.slice(0, start) + tag + text.slice(end), 'utf8');
}
