import { QueryFailedError } from 'typeorm';

import { errorCodeOf } from './error-code';

describe('errorCodeOf', () => {
  it('returns the code of an error, or of the driver error inside a QueryFailedError', () => {
    expect(errorCodeOf(Object.assign(new Error('x'), { code: 'ECONNECTION' }))).toBe('ECONNECTION');
    const driverError = Object.assign(new Error('x'), { code: '23505' });
    expect(errorCodeOf(new QueryFailedError('INSERT', [], driverError))).toBe('23505');
  });

  it('is undefined without a code', () => {
    expect(errorCodeOf(new Error('x'))).toBeUndefined();
    expect(errorCodeOf('x')).toBeUndefined();
  });
});
