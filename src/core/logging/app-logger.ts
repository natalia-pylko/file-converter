import { ConsoleLogger, LogLevel } from '@nestjs/common';

import { isLogEvent } from './log-event';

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

/**
 * Nest's ConsoleLogger that understands LogEvent objects:
 * - text (development): prints only `message`, the fields are already in it for humans;
 * - JSON (production): `{ level, timestamp, context, message, ...fields }` — fields are searchable.
 */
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

  protected getJsonLogObject(message: unknown, options: JsonLogOptions): JsonLogObject {
    const base = super.getJsonLogObject(message, options);

    return isLogEvent(message) ? { ...base, ...message } : base;
  }
}
