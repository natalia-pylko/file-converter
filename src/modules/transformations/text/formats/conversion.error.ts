import type { ConversionErrorCode } from './text-format.types';

/** Carries only a safe code: a library message may quote the document. */
export class ConversionError extends Error {
  constructor(readonly code: ConversionErrorCode) {
    super(code);
    this.name = 'ConversionError';
  }
}
