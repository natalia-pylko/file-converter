import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { FastifyReply, FastifyRequest } from 'fastify';

import { LogEvent } from '@/core/logging/log-event';

import { pathOf } from './request-logging';
import { RetryAfterException } from './retry-after.exception';

/**
 * Global filter: logs every failed request, then lets Nest build the usual error response.
 * Covers errors thrown before the handler too (400 from ValidationPipe, 429 from ThrottlerGuard).
 * Logs method, path (no query string), status, reason and request id — never the request body.
 * The access log (request-logging.ts) has the status of every request; this line adds the reason.
 */
@Catch()
export class HttpExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() === 'http') {
      const http = host.switchToHttp();
      this.log(exception, http.getRequest<FastifyRequest>());
      if (exception instanceof RetryAfterException) {
        // Headers set before super.catch stay on the reply it sends.
        http.getResponse<FastifyReply>().header('Retry-After', exception.retryAfterSeconds);
      }
    }

    super.catch(exception, host);
  }

  private log(exception: unknown, request: FastifyRequest): void {
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const path = pathOf(request.url);
    const reason = reasonOf(exception);
    const event: LogEvent = {
      message: `${request.method} ${path} -> ${status}: ${reason} reqId=${request.id}`,
      method: request.method,
      path,
      status,
      reason,
      requestId: request.id,
    };

    if (status >= 500) {
      // The stack of unknown errors is logged by BaseExceptionFilter itself.
      this.logger.error(event);
    } else {
      this.logger.warn(event);
    }
  }
}

/** Short reason: validation messages for 400, exception message otherwise. */
function reasonOf(exception: unknown): string {
  if (!(exception instanceof HttpException)) {
    return 'Internal server error';
  }

  const response = exception.getResponse();
  if (typeof response === 'object' && 'message' in response) {
    const { message } = response as { message: unknown };
    return Array.isArray(message) ? message.join('; ') : String(message);
  }

  return exception.message;
}
