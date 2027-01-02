import { UserStatus } from '../../user-status.enum';
import type { UserListQuery } from '../user-list.types';
import { queryTagInput } from './query-tag-input';

const query: UserListQuery = {
  limit: 20,
  sort: 'createdAt',
  order: 'desc',
  status: null,
  search: null,
};

describe('queryTagInput', () => {
  it('lists the six parameters in a fixed order', () => {
    expect(queryTagInput(query)).toBe('[20,null,null,null,"createdAt","desc"]');
    expect(
      queryTagInput({
        ...query,
        status: UserStatus.Active,
        search: { by: 'displayName', q: 'a","b' },
      }),
    ).toBe('[20,"displayName","a\\",\\"b","active","createdAt","desc"]');
  });
});
