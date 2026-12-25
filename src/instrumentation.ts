// Loaded with `node --require` before Nest, Fastify, pg and ioredis: instrumentation patches them on import.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { startTelemetry } from './core/telemetry/start-telemetry';

const { version } = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as {
  version: string;
};

startTelemetry({ serviceVersion: version, environment: process.env.NODE_ENV ?? 'development' });
