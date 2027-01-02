import { BadRequestException } from '@nestjs/common';

import { assertEmptyBody } from './assert-empty-body';

describe('assertEmptyBody', () => {
  it.each([[undefined], [null], [{}]])('accepts %j', (body) => {
    expect(() => assertEmptyBody(body)).not.toThrow();
  });

  it.each([[{ method: 'otp' }], [[]], ['text'], [0]])('rejects %j', (body) => {
    expect(() => assertEmptyBody(body)).toThrow(BadRequestException);
  });
});
