import type { ImageErrorCode } from '../../converter.types';

/** The root `<svg …>` start tag: its attributes by name and its bounds in the decoded text. */
export interface SvgRoot {
  attributes: ReadonlyMap<string, string>;
  start: number;
  end: number;
}

export type SvgCheck =
  | { ok: true; text: string; root: SvgRoot }
  | { ok: false; code: ImageErrorCode };
