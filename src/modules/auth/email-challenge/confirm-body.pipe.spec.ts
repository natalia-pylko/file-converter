import { BadRequestException } from '@nestjs/common';

import { ConfirmMagicLinkDto } from '@/modules/auth/registration/dto/confirm-magic-link.dto';
import { ConfirmOtpDto } from '@/modules/auth/registration/dto/confirm-otp.dto';

import { ConfirmBodyPipe } from './confirm-body.pipe';

const ATTEMPT_ID = '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70';
const TOKEN = 'q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM';

describe('ConfirmBodyPipe', () => {
  // Registration DTOs as a real pair; the pipe itself knows no concrete DTO.
  const pipe = new ConfirmBodyPipe(ConfirmOtpDto, ConfirmMagicLinkDto);

  /** The 400 response body the client would get. */
  const responseOf = async (value: unknown): Promise<unknown> => {
    try {
      await pipe.transform(value);
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      return (error as BadRequestException).getResponse();
    }
    throw new Error('expected 400');
  };

  const rejects = async (value: unknown): Promise<void> => {
    await expect(pipe.transform(value)).rejects.toBeInstanceOf(BadRequestException);
  };

  it('accepts attemptId + code as ConfirmOtpDto', async () => {
    const dto = await pipe.transform({ attemptId: ATTEMPT_ID, code: '004217' });

    expect(dto).toBeInstanceOf(ConfirmOtpDto);
    expect(dto).toEqual({ attemptId: ATTEMPT_ID, code: '004217' });
  });

  it('accepts token as ConfirmMagicLinkDto', async () => {
    const dto = await pipe.transform({ token: TOKEN });

    expect(dto).toBeInstanceOf(ConfirmMagicLinkDto);
    expect(dto).toEqual({ token: TOKEN });
  });

  it('strips unknown fields, like the global ValidationPipe', async () => {
    const dto = await pipe.transform({ token: TOKEN, status: 'active' });

    expect(dto).toEqual({ token: TOKEN });
  });

  it('rejects a mixed body (token together with code or attemptId)', async () => {
    await rejects({ token: TOKEN, code: '004217' });
    await rejects({ token: TOKEN, attemptId: ATTEMPT_ID });
  });

  it.each([
    ['an empty body', {}],
    ['a 5-digit code', { attemptId: ATTEMPT_ID, code: '12345' }],
    ['a numeric code (leading zeros would be lost)', { attemptId: ATTEMPT_ID, code: 123456 }],
    ['a code with letters', { attemptId: ATTEMPT_ID, code: '12a456' }],
    ['a non-uuid attemptId', { attemptId: 'attempt-1', code: '004217' }],
    ['a malformed token', { token: 'short' }],
    ['a token of the wrong type', { token: 42 }],
    ['not an object', 'token'],
    ['an array', [{ token: TOKEN }]],
    ['null', null],
  ])('rejects %s', async (_case, value) => {
    await rejects(value);
  });

  it('returns validation messages as a list (same shape as ValidationPipe)', async () => {
    const response = await responseOf({ attemptId: 'attempt-1', code: '1' });

    expect(response).toMatchObject({
      statusCode: 400,
      message: expect.arrayContaining([
        'attemptId must be a UUID',
        'code must be 6 digits',
      ]) as unknown,
    });
  });
});
