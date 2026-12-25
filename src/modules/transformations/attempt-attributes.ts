import type { Attributes } from '@opentelemetry/api';

import type { AttemptFields } from './transformations.types';

export type AttemptOutcome = 'success' | 'error' | 'rejected';

/** Low-cardinality attributes only: no user, attempt id or size, which would make a series per request. */
export function attemptAttributes(
  outcome: AttemptOutcome,
  { type, sourceFormat, targetFormat }: AttemptFields,
  errorCode?: string,
): Attributes {
  // A rejected attempt may carry an unregistered pair typed by the client.
  const pair = outcome !== 'rejected' && {
    'transformation.source_format': sourceFormat,
    'transformation.target_format': targetFormat,
  };
  return {
    'transformation.type': type,
    'transformation.outcome': outcome,
    ...pair,
    ...(errorCode !== undefined && { 'error.type': errorCode }),
  };
}
