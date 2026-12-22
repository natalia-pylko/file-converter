import { KeyedHmac } from '@/core/crypto/keyed-hmac';

import { UserStatus } from '../../user-status.enum';
import { InvalidCursorException } from '../user-list.exceptions';
import type { UserListSettings } from '../user-list.settings';
import type { UserListQuery } from '../user-list.types';
import { UserListCursorCodec } from './user-list-cursor.codec';
import type { CursorProblem, CursorState } from './user-list-cursor.types';

const KEYS = {
  old: new KeyedHmac('old-cursor-key-of-at-least-32-bytes'),
  current: new KeyedHmac('current-cursor-key-of-at-least-32-bytes'),
};
const codecWith = (activeKid: keyof typeof KEYS, kids: (keyof typeof KEYS)[]) =>
  new UserListCursorCodec({
    cursorKeys: new Map(kids.map((kid) => [kid, KEYS[kid]])),
    activeKid,
  } as unknown as UserListSettings);

const ISSUED_AT = new Date('2026-12-22T10:00:00.250Z');
const at = (offsetMs: number) => new Date(ISSUED_AT.getTime() + offsetMs);
const MINUTE = 60_000;

const query: UserListQuery = {
  limit: 20,
  sort: 'createdAt',
  order: 'desc',
  status: UserStatus.Active,
  search: { by: 'email', q: 'private@example' },
};
const state: CursorState = {
  snapshotAt: '2026-12-22T10:00:00.123456Z',
  issuedAt: ISSUED_AT,
  after: { createdAt: '2026-12-21T09:08:07.000001Z', id: '0b9f6c1e-3d2a-4f5b-8c7d-1e2f3a4b5c6d' },
};

const toBase64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const payloadOf = (cursor: string) =>
  JSON.parse(Buffer.from(cursor.split('.')[0], 'base64url').toString()) as Record<string, unknown>;
/** A cursor with a right signature over a payload the server would never write. */
const forge = (changes: Record<string, unknown>, cursor: string) => {
  const payload = toBase64({ ...payloadOf(cursor), ...changes });
  return `${payload}.${KEYS.current.hash(`users-list-cursor:${payload}`)}`;
};

describe('UserListCursorCodec', () => {
  const codec = codecWith('current', ['old', 'current']);
  const cursor = codec.encode(query, state);

  const problemOf = (value: string, now = at(MINUTE), asked = query): CursorProblem | 'none' => {
    try {
      codec.decode(value, asked, now);
      return 'none';
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidCursorException);
      return (error as InvalidCursorException).problem;
    }
  };

  it.each(['createdAt', 'id'] as const)(
    'gives the state back with its microseconds, sort=%s',
    (sort) => {
      const asked = { ...query, sort };
      expect(codec.decode(codec.encode(asked, state), asked, at(MINUTE))).toEqual(state);
    },
  );

  it('writes the ten fields of the course in a fixed order', () => {
    const payload = payloadOf(cursor);
    expect(Object.entries(payload)).toEqual([
      ['v', 1],
      ['kid', 'current'],
      ['sort', 'createdAt'],
      ['order', 'desc'],
      ['snapshotAt', state.snapshotAt],
      ['lastSortValue', state.after.createdAt],
      ['lastTieBreaker', state.after.id],
      ['queryTag', expect.stringMatching(/^[0-9a-f]{64}$/)],
      ['issuedAt', '2026-12-22T10:00:00.250Z'],
      ['expiresAt', '2026-12-22T10:15:00.250Z'],
    ]);
    expect(payloadOf(codec.encode({ ...query, sort: 'id' }, state))).toMatchObject({
      lastSortValue: state.after.id,
      lastTieBreaker: state.after.createdAt,
    });
  });

  it('shows neither the search nor the status to whoever decodes it', () => {
    const text = JSON.stringify(payloadOf(cursor));
    expect(text).not.toMatch(/private|example|email|active/);
  });

  it('signs the payload and the query with different prefixes', () => {
    const [payload, signature] = cursor.split('.');
    expect(KEYS.current.matches(`users-list-cursor:${payload}`, signature)).toBe(true);
    expect(
      KEYS.current.matches(
        'users-list-query:[20,"email","private@example","active","createdAt","desc"]',
        String(payloadOf(cursor).queryTag),
      ),
    ).toBe(true);
  });

  it('rejects a change of any single character', () => {
    for (let i = 0; i < cursor.length; i += 1) {
      const changed = `${cursor.slice(0, i)}${cursor[i] === 'A' ? 'B' : 'A'}${cursor.slice(i + 1)}`;
      expect(problemOf(changed)).not.toBe('none');
    }
  });

  it('rejects a well-formed signature with any digit changed', () => {
    const [payload, signature] = cursor.split('.');
    for (let i = 0; i < signature.length; i += 1) {
      const digit = signature[i] === '0' ? '1' : '0';
      const changed = signature.slice(0, i) + digit + signature.slice(i + 1);
      expect(problemOf(`${payload}.${changed}`)).toBe('signature');
    }
  });

  it('rejects a payload signed by somebody else', () => {
    const payload = toBase64({ ...payloadOf(cursor), order: 'asc' });
    expect(problemOf(`${payload}.${cursor.split('.')[1]}`)).toBe('signature');
  });

  it.each([
    ['nothing', ''],
    ['no signature', cursor.split('.')[0]],
    ['an empty signature', `${cursor.split('.')[0]}.`],
    ['a third part', `${cursor}.x`],
    ['an extra character after the signature', `${cursor}z`],
    ['an extra hex digit after the signature', `${cursor}0`],
    ['an upper-case signature', cursor.replace(/[^.]+$/, (hex) => hex.toUpperCase())],
    ['padding', cursor.replace('.', '=.')],
    ['not base64url', `!!!.${'a'.repeat(64)}`],
    ['not JSON', `${Buffer.from('{').toString('base64url')}.${'a'.repeat(64)}`],
    ['JSON null', `${toBase64(null)}.${'a'.repeat(64)}`],
    ['a JSON array', `${toBase64([1])}.${'a'.repeat(64)}`],
    ['a kid that is not a string', forge({ kid: 5 }, cursor)],
    ['more than 2048 characters', forge({ extra: 'x'.repeat(2048) }, cursor)],
  ])('rejects %s as malformed', (_case, value) => {
    expect(problemOf(value)).toBe('malformed');
  });

  it.each<[string, Record<string, unknown>, CursorProblem]>([
    ['another version', { v: 2 }, 'version'],
    ['a version as text', { v: '1' }, 'version'],
    ['an unknown key', { kid: 'next' }, 'unknown_key'],
    ['a kid from the object prototype', { kid: '__proto__' }, 'unknown_key'],
    ['a signature of another key', { kid: 'old' }, 'signature'],
    ['an unknown sort', { sort: 'email' }, 'malformed'],
    ['an unknown order', { order: 'ASC' }, 'malformed'],
    ['a snapshot without microseconds', { snapshotAt: '2026-12-22T10:00:00Z' }, 'malformed'],
    ['an impossible date', { snapshotAt: '2026-13-45T10:00:00.000000Z' }, 'malformed'],
    ['30 February', { snapshotAt: '2026-02-30T10:00:00.000000Z' }, 'malformed'],
    ['the year 0000', { snapshotAt: '0000-01-01T10:00:00.000000Z' }, 'malformed'],
    ['a position that is not a UUID', { lastTieBreaker: 'x' }, 'malformed'],
    ['a position without a time', { lastSortValue: null }, 'malformed'],
    ['a tag that is not a hash', { queryTag: 'x' }, 'malformed'],
    ['an issue time that is not a date', { issuedAt: 'yesterday' }, 'malformed'],
    ['an interval of 14 minutes', { expiresAt: '2026-12-22T10:14:00.250Z' }, 'time'],
    ['an interval of 16 minutes', { expiresAt: '2026-12-22T10:16:00.250Z' }, 'time'],
    ['another order than asked', { order: 'asc' }, 'query_mismatch'],
    [
      'another sort than asked',
      { sort: 'id', lastSortValue: state.after.id, lastTieBreaker: state.after.createdAt },
      'query_mismatch',
    ],
  ])('rejects %s even with a right signature', (_case, changes, problem) => {
    expect(problemOf(forge(changes, cursor))).toBe(problem);
  });

  it('lives for 15 minutes from the first page, not a millisecond more', () => {
    expect(problemOf(cursor, at(15 * MINUTE - 1))).toBe('none');
    expect(problemOf(cursor, at(15 * MINUTE))).toBe('expired');
  });

  it('forgives 30 seconds of clock difference between servers', () => {
    expect(problemOf(cursor, at(-30_000))).toBe('none');
    expect(problemOf(cursor, at(-31_000))).toBe('time');
  });

  it.each<[string, Partial<UserListQuery>]>([
    ['limit', { limit: 21 }],
    ['searchBy', { search: { by: 'displayName', q: 'private@example' } }],
    ['q', { search: { by: 'email', q: 'private@exampl' } }],
    ['no search', { search: null }],
    ['status', { status: UserStatus.Blocked }],
    ['no status', { status: null }],
    ['sort', { sort: 'id' }],
    ['order', { order: 'asc' }],
  ])('rejects another query: %s', (_case, changes) => {
    expect(problemOf(cursor, at(MINUTE), { ...query, ...changes })).toBe('query_mismatch');
  });

  it('after a rotation reads the old key and signs with the active one', () => {
    const before = codecWith('old', ['old']).encode(query, state);

    const decoded = codec.decode(before, query, at(MINUTE));
    expect(decoded).toEqual(state);
    expect(payloadOf(before).kid).toBe('old');
    expect(payloadOf(codec.encode(query, decoded)).kid).toBe('current');
  });

  it('rejects a cursor whose key was removed from the ring', () => {
    const removed = codecWith('current', ['current']);
    const before = codecWith('old', ['old']).encode(query, state);
    expect(() => removed.decode(before, query, at(MINUTE))).toThrow(InvalidCursorException);
  });

  it('answers every cause with the same body', () => {
    const body = {
      statusCode: 400,
      error: 'Bad Request',
      message: 'The cursor is invalid or expired, start from the first page',
      code: 'invalid_cursor',
    };
    expect(new InvalidCursorException('signature').getResponse()).toEqual(body);
    expect(new InvalidCursorException('expired').getResponse()).toEqual(body);
  });
});
