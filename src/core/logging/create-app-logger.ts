import { ConsoleLogger } from '@nestjs/common';

/**
 * Production: one JSON object per line (level, timestamp, context, message) — easy to parse and search
 * in a log system. Development/test: the usual coloured text for humans.
 */
export function createAppLogger(nodeEnv: string): ConsoleLogger {
  const production = nodeEnv === 'production';

  return new ConsoleLogger({ json: production, colors: !production });
}
