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

export interface SvgSize {
  width: number;
  height: number;
}

/** Sides the client asked for in `options`. */
export interface RequestedSize {
  width?: number;
  height?: number;
}

export interface DeclaredSize {
  /** In CSS pixels; null when the file gives no ratio and size. */
  intrinsic: SvgSize | null;
  viewBox: SvgSize | null;
}
