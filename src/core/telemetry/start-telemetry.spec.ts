import { envDetector } from '@opentelemetry/resources';

import { TELEMETRY_SHUTDOWN_TIMEOUT_MS } from './telemetry.constants';

const start = jest.fn();
const shutdown = jest.fn();
const configs: unknown[] = [];

jest.mock('@opentelemetry/sdk-node', () => ({
  NodeSDK: jest.fn().mockImplementation((config: unknown) => {
    configs.push(config);
    return { start, shutdown };
  }),
}));

const instrumentations = [{ instrumentationName: 'fake' }];
jest.mock('./build-instrumentations', () => ({ buildInstrumentations: () => instrumentations }));

type Telemetry = typeof import('./start-telemetry');
const options = { serviceVersion: '1.2.3', environment: 'production' };

/** Fresh module: the started SDK is module state. */
function load(): Telemetry {
  let telemetry!: Telemetry;
  jest.isolateModules(() => {
    telemetry = jest.requireActual<Telemetry>('./start-telemetry');
  });
  return telemetry;
}

describe('start-telemetry', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    configs.length = 0;
  });

  it('describes the service by name, version and environment, without the host', () => {
    load().createTelemetrySdk(options);

    const { resource } = configs[0] as { resource: { attributes: Record<string, unknown> } };
    expect(resource.attributes).toEqual({
      'service.name': 'file-converter',
      'service.version': '1.2.3',
      'deployment.environment.name': 'production',
    });
  });

  it('reads only OTEL_RESOURCE_ATTRIBUTES, no host or process detectors', () => {
    load().createTelemetrySdk(options);

    const { resourceDetectors } = configs[0] as { resourceDetectors: unknown[] };
    expect(resourceDetectors).toEqual([envDetector]);
  });

  it('exports traces and metrics and loads the instrumentations', () => {
    load().createTelemetrySdk(options);

    const config = configs[0] as {
      spanProcessors?: object[];
      metricReaders?: object[];
      instrumentations?: object[];
    };
    // Redaction must run before the exporting processor.
    // Names, not classes: isolateModules loads its own copies.
    expect(config.spanProcessors?.map((p) => p.constructor.name)).toEqual([
      'UrlRedactionProcessor',
      'BatchSpanProcessor',
    ]);
    expect(config.metricReaders).toHaveLength(1);
    expect(config.instrumentations).toBe(instrumentations);
  });

  it('starts the SDK once', () => {
    const telemetry = load();
    telemetry.startTelemetry(options);
    telemetry.startTelemetry(options);

    expect(start).toHaveBeenCalledTimes(1);
  });

  it('shuts down nothing when it was never started', async () => {
    await expect(load().shutdownTelemetry()).resolves.toBeUndefined();
    expect(shutdown).not.toHaveBeenCalled();
  });

  it('flushes on shutdown and survives an unreachable collector', async () => {
    const telemetry = load();
    telemetry.startTelemetry(options);
    shutdown.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    await expect(telemetry.shutdownTelemetry()).resolves.toBeUndefined();
    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  describe('shutdown time limit', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('stops waiting for a collector that never answers', async () => {
      const telemetry = load();
      telemetry.startTelemetry(options);
      shutdown.mockReturnValueOnce(new Promise<void>(() => undefined));
      let done = false;
      void telemetry.shutdownTelemetry().then(() => (done = true));

      await jest.advanceTimersByTimeAsync(TELEMETRY_SHUTDOWN_TIMEOUT_MS - 1);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
    });

    it('leaves no timer behind after a fast shutdown', async () => {
      const telemetry = load();
      telemetry.startTelemetry(options);
      shutdown.mockResolvedValueOnce(undefined);

      await telemetry.shutdownTelemetry();

      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
