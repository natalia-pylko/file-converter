import type { UserDataEraser } from './erasure.types';
import { UserDataErasers } from './user-data-erasers';

const eraser = (name: string, tables: string[] = []): UserDataEraser => ({
  name,
  tables,
  eraseUserData: () => Promise.resolve({ status: 'succeeded' }),
});

describe('UserDataErasers', () => {
  let erasers: UserDataErasers;

  beforeEach(() => {
    erasers = new UserDataErasers();
  });

  it('returns the registered erasers in the order of registration', () => {
    const first = eraser('first');
    const second = eraser('second');

    erasers.register(first);
    erasers.register(second);

    expect(erasers.all()).toEqual([first, second]);
  });

  it('refuses a second eraser with the same name and keeps the first', () => {
    const first = eraser('photo');
    erasers.register(first);

    expect(() => erasers.register(eraser('photo', ['other']))).toThrow(/already registered/);
    expect(erasers.all()).toEqual([first]);
    expect([...erasers.coveredTables()]).toEqual([]);
  });

  it('covers the tables of the erasers and the explicitly covered ones', () => {
    erasers.register(eraser('photo', ['photos']));
    erasers.markCovered(['roles', 'codes']);

    expect([...erasers.coveredTables()].sort()).toEqual(['codes', 'photos', 'roles']);
  });
});
