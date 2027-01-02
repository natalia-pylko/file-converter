import { findDuplicateJsonKey } from '@/core/http/request/find-duplicate-json-key';

import type { ConversionOptions } from '../../converter.types';
import { InvalidOptionsException } from '../../transformations.exceptions';
import type { ImageTarget } from '../image-format.types';

const COLOR = /^#[0-9a-f]{6}$/i;

const isQuality = (value: unknown): boolean =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 100;
const isColor = (value: unknown): boolean => typeof value === 'string' && COLOR.test(value);

/** Fields that fit each target; any other field is refused, not ignored. */
const FIELDS: Readonly<Record<ImageTarget, ReadonlyMap<string, (value: unknown) => boolean>>> = {
  jpeg: new Map([
    ['quality', isQuality],
    ['background', isColor],
  ]),
  png: new Map(),
};

/** Course 4.2.2 §1.3: the text field `options` is JSON; the defaults are set by the converter. */
export function parseImageOptions(raw: string | undefined, target: ImageTarget): ConversionOptions {
  if (raw === undefined) {
    return {};
  }
  const options = parseObject(raw);
  const fields = FIELDS[target];
  if (!options || !Object.entries(options).every(([key, value]) => fields.get(key)?.(value))) {
    throw new InvalidOptionsException();
  }
  return options;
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
