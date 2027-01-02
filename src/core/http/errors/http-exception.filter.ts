import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { context, trace } from '@opentelemetry/api';
import { getRPCMetadata } from '@opentelemetry/core';
import { FastifyReply, FastifyRequest } from 'fastify';

import { DatabaseUnavailableException } from '@/core/database/database-unavailable.exception';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { errorCodeOf } from '@/core/logging/error-code';
import { errorFieldsOf } from '@/core/logging/error-fields';
import { LogEvent } from '@/core/logging/log-event';
import { stackFramesOf } from '@/core/logging/stack-frames';
import { recordSpanError } from '@/core/telemetry/record-span-error';

import { pathOf } from '../request/request-logging';
import { RetryAfterException } from './retry-after.exception';

const UNKNOWN_ERROR = 'Internal server error';

/** Logs why a request failed (the access log has only the status); never the request body. */
@Catch()
export class HttpExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('HTTP');
  // The HTTP adapter is injected into BaseExceptionFilter as a property, so super() needs no args.
  constructor(private readonly database: DatabaseOutageCheck) {
    super();
  }

  catch(caught: unknown, host: ArgumentsHost): void {
    // Any layer may hit a DB outage; mapping it once here keeps services free of try/catch.
    const exception = this.database.isUnavailable(caught)
      ? new DatabaseUnavailableException()
      : caught;

    if (host.getType() === 'http') {
      const http = host.switchToHttp();
      this.log(exception, http.getRequest<FastifyRequest>(), errorCodeOf(caught));
      if (exception instanceof RetryAfterException) {
        // Headers set before super.catch stay on the reply it sends.
        http.getResponse<FastifyReply>().header('Retry-After', exception.retryAfterSeconds);
      }
    }

    const answer = exception instanceof HttpException ? exception : this.toHttpException(exception);
    // By the status sent: a parser error carries its own 4xx.
    const span = answer.getStatus() >= 500 ? serverSpan() : undefined;
    if (span) recordSpanError(span, caught);

    super.catch(answer, host);
  }

  /** The body Nest would send. Nest prints any other error whole: message, SQL and parameters. */
  private toHttpException(error: unknown): HttpException {
    const { statusCode, message } = this.isHttpError(error)
      ? error
      : { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: UNKNOWN_ERROR };
    return new HttpException({ statusCode, message }, statusCode);
  }

  private log(exception: unknown, request: FastifyRequest, errorCode?: string): void {
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const path = pathOf(request.url);
    const reason = reasonOf(exception);
    const unexpected = exception instanceof HttpException ? undefined : errorFieldsOf(exception);
    // In the text too: dev output prints only the message.
    const details = unexpected
      ? ` (${[unexpected.errorName, unexpected.errorCode].filter(Boolean).join(' ')})`
      : '';
    const event: LogEvent = {
      message: `${request.method} ${path} -> ${status}: ${reason}${details} reqId=${request.id}`,
      method: request.method,
      path,
      status,
      reason,
      requestId: request.id,
      ...(errorCode && { errorCode }),
      ...unexpected,
    };

    if (status >= 500) {
      // An HttpException is thrown on purpose: its reason is enough.
      const stack = unexpected && stackFramesOf(exception);
      this.logger.error(event, ...(stack ? [stack] : []));
    } else {
      this.logger.warn(event);
    }
  }
}

/** Short reason: validation messages for 400, exception message otherwise. */
function reasonOf(exception: unknown): string {
  if (!(exception instanceof HttpException)) {
    return UNKNOWN_ERROR;
  }

  const response = exception.getResponse();
  if (typeof response === 'object' && 'message' in response) {
    const { message } = response as { message: unknown };
    return Array.isArray(message) ? message.join('; ') : String(message);
  }

  return exception.message;
}

/** The HTTP server span the instrumentation keeps in the context; the active one here is a Fastify child. */
function serverSpan() {
  return getRPCMetadata(context.active())?.span ?? trace.getActiveSpan();
}
