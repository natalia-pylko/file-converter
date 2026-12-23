import { findDuplicateJsonKey } from '@/core/http/request/find-duplicate-json-key';

import { InvalidOptionsException } from '../../transformations.exceptions';
import { MAX_SIDE } from '../image-format.constants';
import type { ImageOptions, ImageSource, ImageTarget } from '../image-format.types';

const COLOR = /^#[0-9a-f]{6}$/i;

const isQuality = (value: unknown): boolean =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 100;
const isSide = (value: unknown): boolean =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_SIDE;
const isColor = (value: unknown): boolean => typeof value === 'string' && COLOR.test(value);

type Fields = ReadonlyMap<string, (value: unknown) => boolean>;

/** Fields of the encoder of each target. */
const TARGET_FIELDS: Readonly<Record<ImageTarget, Fields>> = {
  jpeg: new Map([
    ['quality', isQuality],
    ['background', isColor],
  ]),
  png: new Map(),
};

/** Fields of the decoder of each source. */
const SOURCE_FIELDS: Readonly<Record<ImageSource, Fields>> = {
  png: new Map(),
  jpeg: new Map(),
  svg: new Map([
    ['width', isSide],
    ['height', isSide],
  ]),
};

/**
 * Course 4.2.2 §1.3: the text field `options` is JSON; the defaults are set by the converter.
 * A field is allowed when the source or the target of the pair uses it; any other is refused, not ignored.
 */
export function parseImageOptions(
  raw: string | undefined,
  source: ImageSource,
  target: ImageTarget,
): ImageOptions {
  if (raw === undefined) {
    return {};
  }
  const options = parseObject(raw);
  const check = (key: string) => TARGET_FIELDS[target].get(key) ?? SOURCE_FIELDS[source].get(key);
  if (!options || !Object.entries(options).every(([key, value]) => check(key)?.(value))) {
    throw new InvalidOptionsException();
  }
  return options as ImageOptions;
}

function parseObject(raw: string): object | null {
  // `JSON.parse` would silently keep the last of two equal keys.
  if (findDuplicateJsonKey(raw) !== null) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
