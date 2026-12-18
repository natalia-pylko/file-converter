import { BadRequestException } from '@nestjs/common';

import { UpdateUserBodyPipe } from './update-user-body.pipe';

describe('UpdateUserBodyPipe', () => {
  const pipe = new UpdateUserBodyPipe();

  const messagesOf = async (body: unknown): Promise<string[]> => {
    const error = await pipe.transform(body).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    return ((error as BadRequestException).getResponse() as { message: string[] }).message;
  };

  it.each([
    ['not an object', 'name'],
    ['an array', [{ displayName: 'A' }]],
    ['null', null],
    ['an empty object', {}],
  ])('rejects %s', async (_case, body) => {
    await expect(pipe.transform(body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['id', 'password', 'passwordHash', 'photoUrl', 'createdAt', 'roles', 'displayname'])(
    'rejects the field %s by name, without echoing its value',
    async (key) => {
      const messages = await messagesOf({ displayName: 'Ada', [key]: 'secret-value' });

      expect(messages).toEqual([`property ${key} is not allowed`]);
      expect(JSON.stringify(messages)).not.toContain('secret-value');
    },
  );

  it('rejects more than three fields', async () => {
    await expect(
      pipe.transform({ displayName: 'A', email: 'a@b.co', status: 'active', extra: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('normalizes a display name and keeps only the sent field', async () => {
    const dto = await pipe.transform({ displayName: '  Rene\u0301 ' });

    expect(dto.displayName).toBe('Ren\u00E9');
    expect(dto.email).toBeUndefined();
    expect(dto.status).toBeUndefined();
  });

  it('accepts null as "clear the name"', async () => {
    await expect(pipe.transform({ displayName: null })).resolves.toMatchObject({
      displayName: null,
    });
  });

  it.each([
    ['only spaces', '   '],
    ['81 characters', 'a'.repeat(81)],
    ['a control character', 'A\u0007'],
    ['a number', 42],
  ])('rejects a display name that is %s', async (_case, displayName) => {
    await expect(pipe.transform({ displayName })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('normalizes the email like registration and keeps +tag', async () => {
    const dto = await pipe.transform({ email: '  User+Tag@Example.COM ' });

    expect(dto.email).toBe('user+tag@example.com');
  });

  it.each([
    ['null', null],
    ['not an email', 'user@'],
    ['longer than 254', `${'a'.repeat(250)}@b.co`],
    ['a number', 1],
  ])('rejects an email that is %s', async (_case, email) => {
    await expect(pipe.transform({ email })).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['active', 'blocked'])('accepts status %s', async (status) => {
    await expect(pipe.transform({ status })).resolves.toMatchObject({ status });
  });

  it.each([null, 'pending', 'deleting', 'deleted', 'ACTIVE'])(
    'rejects status %s',
    async (status) => {
      await expect(pipe.transform({ status })).rejects.toBeInstanceOf(BadRequestException);
    },
  );

  it('accepts all three fields at once', async () => {
    await expect(
      pipe.transform({ displayName: 'Ada', email: 'ada@example.com', status: 'blocked' }),
    ).resolves.toMatchObject({ displayName: 'Ada', email: 'ada@example.com', status: 'blocked' });
  });
});
