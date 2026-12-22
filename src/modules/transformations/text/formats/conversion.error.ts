import type { DocumentErrorCode } from '../../converter.types';

/** Carries only a safe code: a library message may quote the document. */
export class ConversionError extends Error {
  constructor(readonly code: DocumentErrorCode) {
    super(code);
    this.name = 'ConversionError';
  }
}
