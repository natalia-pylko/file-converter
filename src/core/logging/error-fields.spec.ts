import { QueryFailedError } from 'typeorm';

import { errorFieldsOf } from './error-fields';

describe('errorFieldsOf', () => {
  it('gives the class and the driver code, nothing else', () => {
    const driverError = Object.assign(new Error('secret'), { code: '23505' });

    expect(errorFieldsOf(new QueryFailedError('INSERT', ['secret'], driverError))).toEqual({
      errorName: 'QueryFailedError',
      errorCode: '23505',
    });
  });

  it('gives the type of a thrown non-error', () => {
    expect(errorFieldsOf('secret')).toEqual({ errorName: 'string' });
  });
});
