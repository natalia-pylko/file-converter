import { Module } from '@nestjs/common';

import { TelemetryShutdown } from './telemetry.shutdown';

@Module({ providers: [TelemetryShutdown] })
export class TelemetryModule {}
