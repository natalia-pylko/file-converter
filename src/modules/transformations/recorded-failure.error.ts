import type { ConversionErrorCode } from './converter.types';

/** The history already has this error: it is logged as a failed conversion, not a rejected request. */
export class RecordedFailure extends Error {
  constructor(readonly code: ConversionErrorCode) {
    super(code);
    this.name = 'RecordedFailure';
  }
}
