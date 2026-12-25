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

import { REQUEST_ID_ATTRIBUTE, UNTRACED_PATHS } from './telemetry.constants';

/** An allowlist instead of auto-instrumentations: fs and dns spans are noise. Headers and bodies are never recorded. */
export function buildInstrumentations(): Instrumentation[] {
  return [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: (request) => isUntracedPath(request.url),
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
    new PgInstrumentation({ enhancedDatabaseReporting: false }),
    new IORedisInstrumentation({ dbStatementSerializer: redisStatement }),
    new NestInstrumentation(),
  ];
}

export function isUntracedPath(url: string | undefined): boolean {
  return url !== undefined && UNTRACED_PATHS.includes(pathOf(url));
}

/** Limiter keys hold emails and user ids, values hold tokens: the command name is enough. */
export const redisStatement: DbStatementSerializer = (command) => command;
