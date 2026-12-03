import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ResendDto } from './resend.dto';

/** Same steps as the global ValidationPipe: transform, then validate with whitelist. */
async function parse(body: object): Promise<{ dto: ResendDto; errors: string[] }> {
  const dto = plainToInstance(ResendDto, body);
  const errors = await validate(dto, { whitelist: true });
  return { dto, errors: errors.flatMap((e) => Object.values(e.constraints ?? {})) };
}

describe('ResendDto', () => {
  it('normalizes the email like RegisterDto (trim + lower case)', async () => {
    const { dto, errors } = await parse({ email: '  User@Example.COM ' });

    expect(errors).toEqual([]);
    expect(dto.email).toBe('user@example.com');
  });

  it('drops a password: resend takes only the email', async () => {
    const { dto } = await parse({ email: 'user@example.com', password: 'Secret123' });

    expect(dto).toEqual({ email: 'user@example.com' });
  });

  it.each([
    ['no email', {}],
    ['not an email', { email: 'user' }],
    ['longer than 254', { email: `${'a'.repeat(250)}@x.io` }],
  ])('rejects %s', async (_case, body) => {
    const { errors } = await parse(body);

    expect(errors.length).toBeGreaterThan(0);
  });

  it('inherits the IsEmail message from RegisterDto', async () => {
    const { errors } = await parse({ email: 'user' });

    expect(errors).toEqual(['email must be a valid email address']);
  });
});
