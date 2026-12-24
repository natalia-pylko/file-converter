import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { USER_ID_MESSAGE, UserIdParamDto } from './user-id-param.dto';

const UUID = '6f1c2a4e-9a57-4c39-8a43-0b7f3e1d2c55';

const parse = async (input: object) => {
  const dto = plainToInstance(UserIdParamDto, input);
  const errors = await validate(dto);
  return {
    userId: dto.userId,
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
};

describe('UserIdParamDto', () => {
  it('lowercases a UUID', async () => {
    await expect(parse({ userId: UUID.toUpperCase() })).resolves.toEqual({
      userId: UUID,
      messages: [],
    });
  });

  it('keeps an id that is not a UUID as sent', async () => {
    await expect(parse({ userId: 'ABC-1' })).resolves.toEqual({ userId: 'ABC-1', messages: [] });
  });

  it.each(['a.b', 'a b', 'ключ', '', 'x'.repeat(129)])('rejects %j', async (userId) => {
    const { messages } = await parse({ userId });

    expect(messages).toEqual([USER_ID_MESSAGE]);
  });

  it.each([{}, { userId: 42 }, { userId: null }, { userId: ['A'] }])(
    'rejects a missing or non-string value: %j',
    async (input) => {
      const { messages } = await parse(input);

      expect(messages).toEqual([USER_ID_MESSAGE]);
    },
  );
});
