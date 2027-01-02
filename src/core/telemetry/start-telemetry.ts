import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { envDetector, resourceFromAttributes } from '@opentelemetry/resources';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';

import { buildInstrumentations } from './build-instrumentations';
import { SERVICE_NAME, TELEMETRY_SHUTDOWN_TIMEOUT_MS } from './telemetry.constants';
import type { TelemetryOptions } from './telemetry.types';
import { UrlRedactionProcessor } from './url-redaction.processor';

// Stable name of the incubating semantic convention, not exported from the stable entry point.
const ATTR_DEPLOYMENT_ENVIRONMENT_NAME = 'deployment.environment.name';

let sdk: NodeSDK | undefined;

/** Endpoint, sampler and OTEL_SDK_DISABLED come from the standard OTEL_* variables. */
export function createTelemetrySdk({ serviceVersion, environment }: TelemetryOptions): NodeSDK {
  return new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: SERVICE_NAME,
      [ATTR_SERVICE_VERSION]: serviceVersion,
      [ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: environment,
    }),
    // OTEL_RESOURCE_ATTRIBUTES only: no host or process details.
    resourceDetectors: [envDetector],
    // Redaction first: the batch processor only sees ended spans.
    spanProcessors: [
      new UrlRedactionProcessor(),
      new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }),
    ],
    metricReaders: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter() })],
    instrumentations: buildInstrumentations(),
  });
}

export function startTelemetry(options: TelemetryOptions): void {
  if (sdk) return;
  sdk = createTelemetrySdk(options);
  sdk.start();
}

/** Sends the last batch; a missing collector must not break the shutdown. */
export async function shutdownTelemetry(): Promise<void> {
  if (!sdk) return;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, TELEMETRY_SHUTDOWN_TIMEOUT_MS);
    timer.unref();
  });
  try {
    await Promise.race([sdk.shutdown().catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
