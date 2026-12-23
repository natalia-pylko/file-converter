export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Course 4.2.2 §1.3.3: elements that run code or embed another document. Compared by local name. */
export const FORBIDDEN_ELEMENTS: ReadonlySet<string> = new Set(['script', 'foreignobject']);

/** CSS that loads something or hides a name behind an escape; anywhere in an attribute or `<style>`. */
export const FORBIDDEN_CSS = ['@import', 'image-set(', 'src(', '\\'] as const;

/** The only reference allowed: a fragment of this document. */
export const LOCAL_REFERENCE = /^#[A-Za-z_][\w.:-]*$/;

export const CSS_URL = /url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi;
