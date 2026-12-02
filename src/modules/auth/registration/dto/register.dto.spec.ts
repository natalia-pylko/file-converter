import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { RegisterDto } from './register.dto';

/** Same steps as the global ValidationPipe: transform, then validate. */
async function check(body: object) {
  const dto = plainToInstance(RegisterDto, body);
  const errors = await validate(dto, { whitelist: true });
  return { dto, failed: errors.map((e) => e.property) };
}

describe('RegisterDto', () => {
  const valid = { email: 'user@example.com', password: 'Secret123' };

  it('accepts a valid body', async () => {
    expect((await check(valid)).failed).toEqual([]);
  });

  describe('email', () => {
    it('is trimmed and lower-cased', async () => {
      const { dto, failed } = await check({ ...valid, email: '  User@Example.COM ' });

      expect(failed).toEqual([]);
      expect(dto.email).toBe('user@example.com');
    });

    it('keeps +tag as part of the address', async () => {
      const { dto } = await check({ ...valid, email: 'User+Tag@example.com' });

      expect(dto.email).toBe('user+tag@example.com');
    });

    it.each([
      ['missing', undefined],
      ['not an email', 'not-an-email'],
      ['not a string', 123],
      ['too long', `${'a'.repeat(250)}@example.com`],
    ])('is rejected when %s', async (_case, email) => {
      expect((await check({ ...valid, email })).failed).toEqual(['email']);
    });

    it('says "valid email address", not the default "must be an email"', async () => {
      const errors = await validate(plainToInstance(RegisterDto, { ...valid, email: 'user' }));

      expect(errors[0].constraints).toEqual({ isEmail: 'email must be a valid email address' });
    });
  });

  describe('password', () => {
    it('accepts any alphabet and keeps surrounding spaces', async () => {
      const { dto, failed } = await check({ ...valid, password: ' пароль12 ' });

      expect(failed).toEqual([]);
      expect(dto.password).toBe(' пароль12 ');
    });

    it.each([
      ['missing', undefined],
      ['shorter than 8', 'Abc1234'],
      ['without a digit', 'Password'],
      ['without a letter', '12345678'],
      ['longer than 128', `a1${'x'.repeat(127)}`],
    ])('is rejected when %s', async (_case, password) => {
      expect((await check({ ...valid, password })).failed).toEqual(['password']);
    });
  });
});
