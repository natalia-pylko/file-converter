import { attemptAttributes } from './attempt-attributes';
import { TransformationType } from './transformation-type.enum';

const FIELDS = {
  transformationId: 'id-1',
  userId: 'user-1',
  type: TransformationType.Image,
  sourceFormat: 'png',
  targetFormat: 'webp',
  inputSize: 5,
  outputSize: 9,
  durationMs: 7,
};

describe('attemptAttributes', () => {
  it('a finished attempt: type, outcome and the registered pair', () => {
    expect(attemptAttributes('success', FIELDS)).toEqual({
      'transformation.type': 'image',
      'transformation.outcome': 'success',
      'transformation.source_format': 'png',
      'transformation.target_format': 'webp',
    });
  });

  it('a failed conversion adds its code', () => {
    expect(attemptAttributes('error', FIELDS, 'timeout')).toMatchObject({
      'transformation.outcome': 'error',
      'error.type': 'timeout',
    });
  });

  it('a rejected attempt has no formats: they may be anything the client sent', () => {
    expect(
      attemptAttributes('rejected', { ...FIELDS, sourceFormat: 'evil-9f1c' }, 'format_unsupported'),
    ).toEqual({
      'transformation.type': 'image',
      'transformation.outcome': 'rejected',
      'error.type': 'format_unsupported',
    });
  });

  it('never the user, the attempt id or sizes', () => {
    const values = Object.values(attemptAttributes('success', FIELDS));
    expect(values).not.toContain('user-1');
    expect(values).not.toContain('id-1');
    expect(values).not.toContain(5);
  });
});
