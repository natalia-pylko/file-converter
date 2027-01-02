import { IMAGE_OUTPUTS } from '../../image/image-format.constants';
import { TEXT_OUTPUTS } from '../../text/text-output.constants';
import { TransformationType } from '../../transformation-type.enum';
import type { StoredFileOutput } from './download.types';

const OUTPUTS: Record<TransformationType, Readonly<Record<string, StoredFileOutput>>> = {
  [TransformationType.File]: TEXT_OUTPUTS,
  [TransformationType.Image]: IMAGE_OUTPUTS,
};

/** Headers of a stored result; null for a format this version does not know. */
export function resolveStoredFileOutput(
  type: TransformationType,
  targetFormat: string,
): StoredFileOutput | null {
  const outputs = OUTPUTS[type];
  return Object.hasOwn(outputs, targetFormat) ? outputs[targetFormat] : null;
}
