import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';

import { codedErrorBody, errorExample } from './error-response.dto';
import { RetryAfterException } from './retry-after.exception';

describe('errorExample', () => {
  it('built-in exceptions: message, error phrase and status', () => {
    expect(errorExample(new ConflictException('Email is already registered'))).toEqual({
      statusCode: 409,
      message: 'Email is already registered',
      error: 'Conflict',
    });
  });

  it('validation errors keep the list of messages', () => {
    expect(errorExample(new BadRequestException(['code must be 6 digits']))).toEqual({
      statusCode: 400,
      message: ['code must be 6 digits'],
      error: 'Bad Request',
    });
  });

  it('a string response (every 429 here) has no `error` field, like the real body', () => {
    expect(errorExample(new HttpException('Too many', HttpStatus.TOO_MANY_REQUESTS))).toEqual({
      statusCode: 429,
      message: 'Too many',
    });
    expect(errorExample(new RetryAfterException('Wait', 60))).toEqual({
      statusCode: 429,
      message: 'Wait',
    });
    expect(errorExample(new ThrottlerException())).toEqual({
      statusCode: 429,
      message: 'ThrottlerException: Too Many Requests',
    });
  });
});

describe('codedErrorBody', () => {
  it("is Nest's body plus `code`; errorExample returns it as is", () => {
    const body = codedErrorBody(401, 'Unauthorized', 'Session is invalid', 'invalid_session');

    expect(errorExample(new UnauthorizedException(body))).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Session is invalid',
      code: 'invalid_session',
    });
  });
});
