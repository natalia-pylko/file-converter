import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { FastifyRequest } from 'fastify';

/**
 * Global filter: logs every failed request, then lets Nest build the usual error response.
 * Covers errors thrown before the handler too (400 from ValidationPipe, 429 from ThrottlerGuard).
 * Logs method, path (no query string), status and reason — never the request body.
 */
@Catch()
export class HttpExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() === 'http') {
      this.log(exception, host.switchToHttp().getRequest<FastifyRequest>());
    }

    super.catch(exception, host);
  }

  private log(exception: unknown, request: FastifyRequest): void {
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const path = request.url.split('?')[0];
    const line = `${request.method} ${path} -> ${status}: ${reasonOf(exception)}`;

    if (status >= 500) {
      // The stack of unknown errors is logged by BaseExceptionFilter itself.
      this.logger.error(line);
    } else {
      this.logger.warn(line);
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
