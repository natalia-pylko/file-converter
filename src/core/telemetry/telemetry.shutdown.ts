import { Injectable, OnApplicationShutdown } from '@nestjs/common';

import { shutdownTelemetry } from './start-telemetry';

/** Nest has stopped taking requests by now; spans of the later DB and Redis close are not sent. */
@Injectable()
export class TelemetryShutdown implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await shutdownTelemetry();
  }
}
