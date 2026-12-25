import { shutdownTelemetry } from './start-telemetry';
import { TelemetryShutdown } from './telemetry.shutdown';

jest.mock('./start-telemetry', () => ({
  shutdownTelemetry: jest.fn().mockResolvedValue(undefined),
}));

describe('TelemetryShutdown', () => {
  it('flushes telemetry when the app stops', async () => {
    await new TelemetryShutdown().onApplicationShutdown();

    expect(shutdownTelemetry).toHaveBeenCalledTimes(1);
  });
});
