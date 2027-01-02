import { errorCodeOf } from './error-code';

/** What is safe to log about any error; never the message: a driver message may hold SQL values. */
export function errorFieldsOf(error: unknown): { errorName: string; errorCode?: string } {
  return {
    errorName: error instanceof Error ? error.constructor.name : typeof error,
    errorCode: errorCodeOf(error),
  };
}
