import { FastifyOtelInstrumentation } from '@fastify/otel';
import type { Instrumentation } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import {
  type DbStatementSerializer,
  IORedisInstrumentation,
} from '@opentelemetry/instrumentation-ioredis';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { ATTR_URL_PATH, ATTR_URL_QUERY } from '@opentelemetry/semantic-conventions';
import type { IncomingMessage } from 'node:http';

import { pathOf, redactedQuery } from './redact-url-query';

import { CLIENT_ATTRIBUTES, REQUEST_ID_ATTRIBUTE, UNTRACED_PATHS } from './telemetry.constants';

/** An allowlist instead of auto-instrumentations: fs and dns spans are noise. Headers and bodies are never recorded. */
export function buildInstrumentations(): Instrumentation[] {
  return [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: (request) => isUntracedPath(request.url),
      // An undefined value is not recorded: the client IP and User-Agent never reach the span.
      startIncomingSpanHook: () => withoutClientDetails(),
      requestHook: (span, request) => {
        const query = redactedQuery((request as IncomingMessage).url ?? '');
        if (query) span.setAttribute(ATTR_URL_QUERY, query);
      },
    }),
    new FastifyOtelInstrumentation({
      registerOnInitialization: true,
      ignorePaths: ({ url }) => isUntracedPath(url),
      requestHook: (span, request) => {
        span.setAttribute(REQUEST_ID_ATTRIBUTE, request.id);
        span.setAttribute(ATTR_URL_PATH, pathOf(request.url));
      },
    }),
    // requireParentSpan: worker polls every few seconds would each be a one-span trace.
    new PgInstrumentation({ enhancedDatabaseReporting: false, requireParentSpan: true }),
    new IORedisInstrumentation({ dbStatementSerializer: redisStatement }),
    new NestInstrumentation(),
  ];
}

export function isUntracedPath(url: string | undefined): boolean {
  return url !== undefined && UNTRACED_PATHS.includes(pathOf(url));
}

export function withoutClientDetails(): Record<string, undefined> {
  return Object.fromEntries(CLIENT_ATTRIBUTES.map((name) => [name, undefined]));
}

/** Limiter keys hold emails and user ids, values hold tokens: the command name is enough. */
export const redisStatement: DbStatementSerializer = (command) => command;
