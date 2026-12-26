import { HttpException } from '@nestjs/common';
import { type Span, SpanStatusCode } from '@opentelemetry/api';

import { errorCodeOrName } from '@/core/logging/error-code';

/** A 4xx is the client's mistake, not a failure; a message may quote input, so only the code. */
export function recordSpanError(span: Span, error: unknown): boolean {
  if (error instanceof HttpException && error.getStatus() < 500) return false;
  span.recordException({ name: errorCodeOrName(error) });
  span.setStatus({ code: SpanStatusCode.ERROR });
  return true;
}
