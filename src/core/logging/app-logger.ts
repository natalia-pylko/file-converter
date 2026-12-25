import { ConsoleLogger, LogLevel } from '@nestjs/common';

import { activeTraceIds } from '@/core/telemetry/active-trace-ids';

import { isLogEvent } from './log-event';
import { requestContext } from './request-context';

const PRODUCTION_LEVELS: LogLevel[] = ['log', 'warn', 'error', 'fatal'];

type JsonLogOptions = {
  context: string;
  logLevel: LogLevel;
  writeStreamType?: 'stdout' | 'stderr';
  errorStack?: unknown;
};

/** Same shapes as in ConsoleLogger's declaration (its protected methods are overridden below). */
type JsonLogObject = {
  level: LogLevel;
  pid: number;
  timestamp: number;
  message: unknown;
  context?: string;
  stack?: unknown;
};

/** LogEvent: text output prints only `message`, JSON spreads the fields so they are searchable. */
export class AppLogger extends ConsoleLogger {
  static create(nodeEnv: string | undefined): AppLogger {
    const production = nodeEnv === 'production';

    return new AppLogger({
      json: production,
      colors: !production,
      // No debug/verbose noise from Nest and libraries in production.
      logLevels: production ? PRODUCTION_LEVELS : undefined,
    });
  }

  protected stringifyMessage(message: unknown, logLevel: LogLevel): string {
    return isLogEvent(message)
      ? this.colorize(message.message, logLevel)
      : (super.stringifyMessage(message, logLevel) as string);
  }

  /** Inside a request every JSON line gets its id and trace ids, so all lines of one request can be found. */
  protected getJsonLogObject(message: unknown, options: JsonLogOptions): JsonLogObject {
    const base = super.getJsonLogObject(message, options);
    const requestId = requestContext.requestId();
    const withRequest = { ...base, ...(requestId && { requestId }), ...activeTraceIds() };

    return isLogEvent(message) ? { ...withRequest, ...message } : withRequest;
  }
}
