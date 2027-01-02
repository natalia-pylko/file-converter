import { Logger } from '@nestjs/common';

import { TransformationType } from './transformation-type.enum';
import { TransformationsAudit } from './transformations.audit';
import {
  ConversionBusyException,
  HistoryUnavailableException,
  UnsupportedFormatException,
} from './transformations.exceptions';

const FIELDS = {
  transformationId: 'id-1',
  userId: 'user-1',
  type: TransformationType.File,
  sourceFormat: 'csv',
  targetFormat: 'json',
  inputSize: 5,
  durationMs: 7,
};

describe('TransformationsAudit', () => {
  const audit = new TransformationsAudit();
  let log: Record<'log' | 'warn' | 'error', jest.SpyInstance>;

  beforeEach(() => {
    log = {
      log: jest.spyOn(Logger.prototype, 'log').mockImplementation(),
      warn: jest.spyOn(Logger.prototype, 'warn').mockImplementation(),
      error: jest.spyOn(Logger.prototype, 'error').mockImplementation(),
    };
  });

  afterEach(() => jest.restoreAllMocks());

  it('success: log with every field of the course', () => {
    audit.succeeded({ ...FIELDS, outputSize: 9 });

    expect(log.log).toHaveBeenCalledWith({
      message: 'Conversion csv → json succeeded in 7 ms',
      event: 'transformation_succeeded',
      result: 'success',
      ...FIELDS,
      outputSize: 9,
    });
  });

  it('a document error: warn with its code', () => {
    audit.failed('invalid_syntax', FIELDS);

    expect(log.warn).toHaveBeenCalledWith({
      message: 'Conversion csv → json failed: invalid_syntax',
      event: 'transformation_failed',
      result: 'error',
      errorCode: 'invalid_syntax',
      ...FIELDS,
    });
  });

  it.each(['timeout', 'internal_error', 'temp_area_unavailable', 'converter_unavailable'])(
    '%s is our failure: error level',
    (code) => {
      audit.failed(code, FIELDS);

      expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ errorCode: code }));
    },
  );

  it('a result that was not staged: error with the cause, the conversion fields', () => {
    audit.saveFailed(FIELDS, 'ENOSPC');

    expect(log.error).toHaveBeenCalledWith({
      message: 'Conversion csv → json: the result was not staged: ENOSPC',
      event: 'transformation_save_failed',
      result: 'error',
      errorCode: 'ENOSPC',
      ...FIELDS,
    });
  });

  it('rejected by the request: warn, the code of the answer, only the known fields', () => {
    const { transformationId, userId, type } = FIELDS;

    audit.rejected(new UnsupportedFormatException(), { transformationId, userId, type });

    expect(log.warn).toHaveBeenCalledWith({
      message: 'Conversion rejected: format_unsupported',
      event: 'transformation_rejected',
      result: 'rejected',
      errorCode: 'format_unsupported',
      transformationId,
      userId,
      type,
    });
  });

  it('an outage: error level, with the code of the cause', () => {
    audit.rejected(new HistoryUnavailableException('23514'), FIELDS);
    audit.rejected(new ConversionBusyException(), FIELDS);

    expect(log.error).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'history_unavailable', causeCode: '23514' }),
    );
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'conversion_busy' }),
    );
  });

  it('an unexpected error: internal_error without its message', () => {
    audit.rejected(new Error('SECRET'), FIELDS);

    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'internal_error' }),
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toContain('SECRET');
  });
});
