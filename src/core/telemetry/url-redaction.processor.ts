import type { Span, SpanProcessor } from '@opentelemetry/sdk-trace';
import { ATTR_URL_FULL } from '@opentelemetry/semantic-conventions';

import { redactedUrl } from './redact-url-query';

/** Nest writes the raw `url.full` and has no hook: the query values are hidden as the span starts. */
export class UrlRedactionProcessor implements SpanProcessor {
  onStart(span: Span): void {
    const url = span.attributes[ATTR_URL_FULL];
    if (typeof url === 'string') span.setAttribute(ATTR_URL_FULL, redactedUrl(url));
  }

  onEnd(): void {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
