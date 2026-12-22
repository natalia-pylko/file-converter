import { ConverterRegistry } from '../converter.registry';
import { TransformationType } from '../transformation-type.enum';
import type { TransformationsSettings } from '../transformations.settings';
import type { TextConversionPool } from './pool/text-conversion.pool';
import type { TextConversionJob, TextConversionResult } from './pool/text-conversion.types';
import { TextConvertersRegistrar } from './text-converters.registrar';

describe('TextConvertersRegistrar', () => {
  const signal = new AbortController().signal;
  let registry: ConverterRegistry;
  let answer: TextConversionResult;
  let jobs: TextConversionJob[];

  beforeEach(() => {
    registry = new ConverterRegistry();
    jobs = [];
    const pool = {
      run: (job: TextConversionJob) => {
        jobs.push(job);
        return Promise.resolve(answer);
      },
    };
    new TextConvertersRegistrar(
      registry,
      pool as unknown as TextConversionPool,
      { maxOutputBytes: 99 } as TransformationsSettings,
    ).onModuleInit();
  });

  it('registers the twelve pairs in the order of the course', () => {
    expect(registry.directions(TransformationType.File)).toEqual([
      { source: 'csv', target: ['json', 'xml', 'yaml'] },
      { source: 'json', target: ['csv', 'xml', 'yaml'] },
      { source: 'xml', target: ['csv', 'json', 'yaml'] },
      { source: 'yaml', target: ['csv', 'json', 'xml'] },
    ]);
  });

  it('success: the pair goes to the pool, the outcome gets the type and extension of the target', async () => {
    answer = { ok: true, size: 5 };

    const outcome = await registry
      .find(TransformationType.File, 'json', 'yaml')
      ?.convert({ inputPath: 'in', outputPath: 'out', signal });

    expect(jobs).toEqual([
      { source: 'json', target: 'yaml', inputPath: 'in', outputPath: 'out', maxOutputBytes: 99 },
    ]);
    expect(outcome).toEqual({
      ok: true,
      size: 5,
      contentType: 'application/yaml; charset=utf-8',
      extension: 'yaml',
    });
  });

  it('failure: only the code leaves the converter', async () => {
    answer = { ok: false, code: 'internal_error', errorName: 'TypeError' };

    const outcome = await registry
      .find(TransformationType.File, 'csv', 'xml')
      ?.convert({ inputPath: 'in', outputPath: 'out', signal });

    expect(outcome).toEqual({ ok: false, code: 'internal_error' });
  });
});
