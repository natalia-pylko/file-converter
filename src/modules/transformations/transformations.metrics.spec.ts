import { metrics } from '@opentelemetry/api';
import { MeterProvider, MetricReader, type MetricData } from '@opentelemetry/sdk-metrics';

import { TransformationType } from './transformation-type.enum';
import { CONVERSION_DURATION_BUCKETS_MS } from './transformations.constants';
import { TransformationsMetrics } from './transformations.metrics';

class TestReader extends MetricReader {
  protected onShutdown(): Promise<void> {
    return Promise.resolve();
  }
  protected onForceFlush(): Promise<void> {
    return Promise.resolve();
  }
}

const FIELDS = {
  transformationId: 'id-1',
  userId: 'user-1',
  type: TransformationType.File,
  sourceFormat: 'csv',
  targetFormat: 'json',
  durationMs: 7,
};

describe('TransformationsMetrics', () => {
  let reader: TestReader;
  let provider: MeterProvider;

  beforeEach(() => {
    reader = new TestReader();
    provider = new MeterProvider({ readers: [reader] });
    metrics.setGlobalMeterProvider(provider);
  });

  afterEach(async () => {
    await provider.shutdown();
    metrics.disable();
  });

  async function collected(): Promise<Map<string, MetricData>> {
    const { resourceMetrics } = await reader.collect();
    const all = resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics);
    return new Map(all.map((metric) => [metric.descriptor.name, metric]));
  }

  it('a success: one conversion and its duration, with the pair', async () => {
    new TransformationsMetrics().record('success', FIELDS);

    const found = await collected();
    const [count] = found.get('transformation.conversions')!.dataPoints;
    expect(count.value).toBe(1);
    expect(count.attributes).toEqual({
      'transformation.type': 'file',
      'transformation.outcome': 'success',
      'transformation.source_format': 'csv',
      'transformation.target_format': 'json',
    });
    const duration = found.get('transformation.duration')!;
    expect(duration.descriptor.unit).toBe('ms');
    expect(duration.dataPoints[0].value).toMatchObject({ count: 1, sum: 7 });
  });

  it('a rejected attempt without a duration: counted, no formats, no histogram point', async () => {
    new TransformationsMetrics().record(
      'rejected',
      { ...FIELDS, durationMs: undefined, sourceFormat: 'evil' },
      'format_unsupported',
    );

    const found = await collected();
    expect(found.get('transformation.conversions')!.dataPoints[0].attributes).toEqual({
      'transformation.type': 'file',
      'transformation.outcome': 'rejected',
      'error.type': 'format_unsupported',
    });
    expect(found.get('transformation.duration')?.dataPoints ?? []).toEqual([]);
  });

  it('a 25 s conversion lands in the bucket up to 30 s', async () => {
    new TransformationsMetrics().record('success', { ...FIELDS, durationMs: 25_000 });

    const [point] = (await collected()).get('transformation.duration')!.dataPoints;
    const { buckets } = point.value as { buckets: { boundaries: number[]; counts: number[] } };
    expect(buckets.boundaries).toEqual(CONVERSION_DURATION_BUCKETS_MS);
    expect(buckets.boundaries[buckets.counts.indexOf(1)]).toBe(30_000);
  });
});
