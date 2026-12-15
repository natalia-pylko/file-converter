import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { RoleBodyDto } from './role-body.dto';

const parse = async (plain: object) => {
  const dto = plainToInstance(RoleBodyDto, plain);
  return { dto, errors: await validate(dto) };
};

describe('RoleBodyDto', () => {
  it('trims and lower-cases the name; trims the description', async () => {
    const { dto, errors } = await parse({ name: '  Team.Lead_2 ', description: '  Leads  ' });

    expect(errors).toEqual([]);
    expect(dto).toMatchObject({ name: 'team.lead_2', description: 'Leads' });
  });

  it('an empty description becomes null', async () => {
    const { dto, errors } = await parse({ name: 'ok', description: '   ' });

    expect(errors).toEqual([]);
    expect(dto.description).toBeNull();
  });

  it.each(['', '1abc', '-abc', 'a b', `a${'b'.repeat(64)}`])(
    'rejects the name %j',
    async (name) => {
      const { errors } = await parse({ name });

      expect(errors.map((e) => e.property)).toEqual(['name']);
    },
  );

  it('accepts 64 characters, rejects a 501-character description', async () => {
    expect((await parse({ name: `a${'b'.repeat(63)}` })).errors).toEqual([]);
    expect((await parse({ name: 'ok', description: 'x'.repeat(501) })).errors).toHaveLength(1);
  });
});
