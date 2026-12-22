import { ConversionError } from './conversion.error';

// CSV and XML have no escape for half of a surrogate pair: UTF-8 would replace it with U+FFFD.
const LONE_SURROGATE = /\p{Surrogate}/u;

/** For the formats without types (CSV, XML): null is an empty string, a nested value is refused. */
export function scalarToText(value: unknown): string {
  if (value === null) {
    return '';
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (typeof value !== 'string' || LONE_SURROGATE.test(value)) {
    throw new ConversionError('unsupported_structure');
  }
  return value;
}
