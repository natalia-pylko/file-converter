import { BadRequestException } from '@nestjs/common';

import { EmailChangeBodyPipe } from './email-change-body.pipe';
import { START_EMAIL_CHANGE_FIELDS, StartEmailChangeDto } from './start-email-change.dto';

describe('EmailChangeBodyPipe', () => {
  const pipe = new EmailChangeBodyPipe(StartEmailChangeDto, START_EMAIL_CHANGE_FIELDS);

  const messagesOf = async (value: unknown): Promise<unknown> => {
    const error = await pipe.transform(value).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    return ((error as BadRequestException).getResponse() as { message: unknown }).message;
  };

  it('normalizes and returns the DTO', async () => {
    const dto = await pipe.transform({ newEmail: '  New+Tag@Example.COM ' });

    expect(dto).toBeInstanceOf(StartEmailChangeDto);
    expect(dto).toEqual({ newEmail: 'new+tag@example.com' });
  });

  it('names an unknown key, never its value', async () => {
    const messages = await messagesOf({ newEmail: 'a@example.com', method: 'secret-value' });

    expect(messages).toEqual(['property method is not allowed']);
    expect(JSON.stringify(messages)).not.toContain('secret-value');
  });

  it.each([
    ['null', null],
    ['an array', [{ newEmail: 'a@example.com' }]],
    ['a string', 'a@example.com'],
  ])('rejects %s as not an object', async (_case, value) => {
    expect(await messagesOf(value)).toEqual(['body must be an object']);
  });

  it('rejects an invalid email with the shared message', async () => {
    expect(await messagesOf({ newEmail: 'nope' })).toContain('email must be a valid email address');
  });
});
