import { isUtf8 } from 'node:buffer';

import { ConversionError } from './conversion.error';

const BOM = '\uFEFF';
const UTF16_BOMS = [Buffer.from([0xff, 0xfe]), Buffer.from([0xfe, 0xff])];

/** Strict UTF-8: a wrong byte is an error, never a replacement character. */
export function decodeText(bytes: Buffer): string {
  if (UTF16_BOMS.some((bom) => bytes.subarray(0, 2).equals(bom))) {
    throw new ConversionError('invalid_encoding');
  }
  if (bytes.includes(0)) {
    throw new ConversionError('binary_content');
  }
  if (!isUtf8(bytes)) {
    throw new ConversionError('invalid_encoding');
  }
  const text = bytes.toString('utf8');
  const content = text.startsWith(BOM) ? text.slice(1) : text;
  if (content === '') {
    throw new ConversionError('invalid_syntax');
  }
  return content;
}
