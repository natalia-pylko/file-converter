import { BadRequestException } from '@nestjs/common';

import { UserStatus } from '../user-status.enum';
import { UserListQueryPipe } from './user-list-query.pipe';
import {
  CURSOR_MESSAGE,
  LIMIT_MESSAGE,
  ORDER_MESSAGE,
  Q_DISPLAY_NAME_MESSAGE,
  Q_EMAIL_MESSAGE,
  Q_ID_MESSAGE,
  Q_MESSAGE,
  SEARCH_BY_MESSAGE,
  SEARCH_PAIR_MESSAGE,
  SORT_MESSAGE,
  STATUS_FILTER_MESSAGE,
  UNKNOWN_PARAM_MESSAGE,
} from './user-list.constants';

describe('UserListQueryPipe', () => {
  const pipe = new UserListQueryPipe();
  const parse = (query: Record<string, unknown>) => pipe.transform(query);

  const messagesOf = async (query: Record<string, unknown>): Promise<unknown> => {
    const error = await parse(query).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    return ((error as BadRequestException).getResponse() as { message: unknown }).message;
  };
  const searchOf = async (searchBy: string, q: string) =>
    (await parse({ searchBy, q })).query.search;

  it('fills the defaults, also for the prototype-less object Fastify gives', async () => {
    const expected = {
      query: { limit: 20, sort: 'createdAt', order: 'desc', status: null, search: null },
      cursor: null,
    };
    expect(await parse({})).toEqual(expected);
    expect(await pipe.transform(Object.create(null))).toEqual(expected);
  });

  it('takes all seven parameters', async () => {
    const input = await parse({
      cursor: 'abc.def',
      limit: '5',
      searchBy: 'email',
      q: ' Ana@Example ',
      status: 'deleting',
      sort: 'id',
      order: 'asc',
    });
    expect(input).toEqual({
      query: {
        limit: 5,
        sort: 'id',
        order: 'asc',
        status: UserStatus.Deleting,
        search: { by: 'email', q: 'ana@example' },
      },
      cursor: 'abc.def',
    });
  });

  it.each([
    ['1', 1],
    ['100', 100],
  ])('accepts limit=%s', async (limit, expected) => {
    expect((await parse({ limit })).query.limit).toBe(expected);
  });

  it.each(['0', '101', '1.5', '-1', '+5', 'abc', '', ' 5', '1e1', '1000'])(
    'rejects limit=%j instead of cutting it',
    async (limit) => {
      expect(await messagesOf({ limit })).toEqual([LIMIT_MESSAGE]);
    },
  );

  it.each([
    ['searchBy', 'photoKey', SEARCH_BY_MESSAGE],
    ['status', 'Active', STATUS_FILTER_MESSAGE],
    ['status', '', STATUS_FILTER_MESSAGE],
    ['sort', 'password_hash', SORT_MESSAGE],
    ['order', 'DESC', ORDER_MESSAGE],
    ['cursor', '', CURSOR_MESSAGE],
  ])('rejects %s=%j', async (param, value, message) => {
    expect(await messagesOf({ q: 'abc', [param]: value })).toEqual([message]);
  });

  it.each([
    ['limit', ['5', '5'], LIMIT_MESSAGE],
    ['searchBy', ['email', 'email'], SEARCH_BY_MESSAGE],
    ['q', ['ana', 'bob'], Q_MESSAGE],
    ['status', ['active', 'active'], STATUS_FILTER_MESSAGE],
    ['sort', ['id', 'id'], SORT_MESSAGE],
    ['order', ['asc', 'asc'], ORDER_MESSAGE],
  ])('rejects a repeated %s', async (param, value, message) => {
    expect(await messagesOf({ [param]: value })).toEqual([message]);
  });

  it('rejects a repeated cursor', async () => {
    expect(await messagesOf({ cursor: ['a', 'b'] })).toContain(CURSOR_MESSAGE);
  });

  it('rejects an unknown parameter without repeating its name: it may be an email', async () => {
    expect(await messagesOf({ 'ana@example.com': '', page: '2' })).toEqual([UNKNOWN_PARAM_MESSAGE]);
  });

  it.each([{ q: 'ana' }, { searchBy: 'email' }])('rejects half of a search: %j', async (query) => {
    expect(await messagesOf(query)).toEqual([SEARCH_PAIR_MESSAGE]);
  });

  describe('searchBy=id', () => {
    it('is lower-cased, like the stored UUID', async () => {
      expect(await searchOf('id', 'AB-c_9')).toEqual({ by: 'id', q: 'ab-c_9' });
    });

    it('accepts 128 characters', async () => {
      expect(await searchOf('id', 'a'.repeat(128))).toEqual({ by: 'id', q: 'a'.repeat(128) });
    });

    it.each(['', 'a'.repeat(129), 'a b', 'a%', 'é', '\u212a', 'a\n'])('rejects %j', async (q) => {
      expect(await messagesOf({ searchBy: 'id', q })).toEqual([Q_ID_MESSAGE]);
    });
  });

  describe('searchBy=email', () => {
    it.each([
      ['abc', 'abc'],
      ['  AbC\t', 'abc'],
      ['%_\\', '%_\\'],
      ['a'.repeat(254), 'a'.repeat(254)],
    ])('accepts %j', async (q, normalized) => {
      expect(await searchOf('email', q)).toEqual({ by: 'email', q: normalized });
    });

    it.each(['', '   ', 'ab', ' ab ', 'a'.repeat(255), 'an a', 'ané', 'an\u007f'])(
      'rejects %j',
      async (q) => {
        expect(await messagesOf({ searchBy: 'email', q })).toEqual([Q_EMAIL_MESSAGE]);
      },
    );
  });

  describe('searchBy=displayName', () => {
    it.each([
      ['3 code points', 'Ana', 'Ana'],
      ['3 emoji', '😀😀😀', '😀😀😀'],
      ['80 code points', '😀'.repeat(80), '😀'.repeat(80)],
      ['a decomposed letter, composed by NFC', ' Rene\u0301 ', 'Ren\u00e9'],
    ])('accepts %s', async (_case, q, normalized) => {
      expect(await searchOf('displayName', q)).toEqual({ by: 'displayName', q: normalized });
    });

    it.each([
      ['empty', ''],
      ['2 emoji (4 UTF-16 units)', '😀😀'],
      ['2 letters after NFC', 'Ne\u0301'],
      ['81 code points', 'a'.repeat(81)],
      ['a control character', 'An\u0000a'],
      ['a C1 control character', 'An\u0085a'],
    ])('rejects %s', async (_case, q) => {
      expect(await messagesOf({ searchBy: 'displayName', q })).toEqual([Q_DISPLAY_NAME_MESSAGE]);
    });
  });

  it('never puts a value into a message', async () => {
    const secret = 'private value ana';
    const queries = [
      ...['cursor', 'limit', 'searchBy', 'status', 'sort', 'order'].map((param) => ({
        [param]: param === 'cursor' ? [secret, secret] : secret,
      })),
      { [secret]: secret },
      { q: secret },
      { searchBy: 'id', q: secret },
      { searchBy: 'email', q: secret },
      { searchBy: 'displayName', q: `${secret}\n${secret}` },
    ];
    for (const query of queries) {
      expect(JSON.stringify(await messagesOf(query))).not.toContain('private');
    }
  });
});
