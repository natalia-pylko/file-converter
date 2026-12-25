import { Injectable } from '@nestjs/common';
import { metrics } from '@opentelemetry/api';

import { SERVICE_NAME } from '@/core/telemetry/telemetry.constants';

import { type AttemptOutcome, attemptAttributes } from './attempt-attributes';
import type { AttemptFields } from './transformations.types';

/** Without the SDK (tests, `npm run start`) the global meter is a no-op. */
@Injectable()
export class TransformationsMetrics {
  private readonly meter = metrics.getMeter(SERVICE_NAME);
  private readonly conversions = this.meter.createCounter('conversions', {
    description: 'Conversion attempts',
    unit: '{conversion}',
  });
  private readonly duration = this.meter.createHistogram('conversion.duration', {
    description: 'Time to convert and record one file',
    unit: 'ms',
  });

  record(outcome: AttemptOutcome, fields: AttemptFields, errorCode?: string): void {
    const attributes = attemptAttributes(outcome, fields, errorCode);
    this.conversions.add(1, attributes);
    if (fields.durationMs !== undefined) this.duration.record(fields.durationMs, attributes);
  }
}
