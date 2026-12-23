export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Course 4.2.2 §1.3.3: elements that run code or embed another document. Compared by local name. */
export const FORBIDDEN_ELEMENTS: ReadonlySet<string> = new Set(['script', 'foreignobject']);

/** CSS that loads something or hides a name behind an escape; anywhere in an attribute or `<style>`. */
export const FORBIDDEN_CSS = ['@import', 'image-set(', 'src(', '\\'] as const;

/** The only reference allowed: a fragment of this document. */
export const LOCAL_REFERENCE = /^#[A-Za-z_][\w.:-]*$/;

export const CSS_URL = /url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi;

/** Course 4.2.2 §1.3.2: the side of an SVG that declares no size. */
export const DEFAULT_SVG_SIDE = 1024;

/** CSS pixels per unit, at 96 per inch; `%`, `em` and `ex` depend on a context the file does not have. */
export const PX_PER_UNIT: Readonly<Record<string, number>> = {
  '': 1,
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  pt: 96 / 72,
  pc: 16,
};
