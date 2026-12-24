import { InvalidHistoryCursorException } from '../history.exceptions';
import type { CursorProblem, HistoryPosition, HistoryQuery } from '../history.types';
import { TransformationStatus } from '../../transformation-status.enum';
import { TransformationType } from '../../transformation-type.enum';
import { decodeHistoryCursor, encodeHistoryCursor } from './history-cursor';

const QUERY: HistoryQuery = {
  limit: 20,
  type: TransformationType.File,
  sourceFormat: 'csv',
  targetFormat: null,
  status: null,
  createdAtFrom: '2026-01-01T00:00:00.000Z',
  createdAtTo: null,
};
const POSITION: HistoryPosition = {
  createdAt: '2026-01-05T10:11:12.123456Z',
  id: '3f0c8a52-9d1e-4b7a-8c3d-1a2b3c4d5e6f',
};

const toCursor = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
const payload = (changes: object = {}): object => ({ v: 1, ...POSITION, q: QUERY, ...changes });

function rejectionOf(cursor: string, query: HistoryQuery = QUERY): InvalidHistoryCursorException {
  let thrown: unknown;
  try {
    decodeHistoryCursor(cursor, query);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(InvalidHistoryCursorException);
  return thrown as InvalidHistoryCursorException;
}

describe('history cursor', () => {
  it('returns the encoded position', () => {
    const cursor = encodeHistoryCursor(QUERY, POSITION);

    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeHistoryCursor(cursor, { ...QUERY })).toEqual(POSITION);
  });

  it('carries only the position even if the given object has more', () => {
    const row = { ...POSITION, userId: 'u1' };

    expect(decodeHistoryCursor(encodeHistoryCursor(QUERY, row), QUERY)).toEqual(POSITION);
    expect(
      Buffer.from(encodeHistoryCursor(QUERY, row), 'base64url').toString('utf8'),
    ).not.toContain('userId');
  });

  it.each<[string, Partial<HistoryQuery>]>([
    ['another limit', { limit: 10 }],
    ['another filter value', { sourceFormat: 'png' }],
    ['an added filter', { status: TransformationStatus.Success }],
    ['a removed filter', { createdAtFrom: null }],
  ])('rejects a cursor used with %s', (_name, changes) => {
    const cursor = encodeHistoryCursor(QUERY, POSITION);

    expect(rejectionOf(cursor, { ...QUERY, ...changes }).problem).toBe('query_mismatch');
  });

  it.each<[string, string, CursorProblem]>([
    ['an empty string', '', 'format'],
    ['garbage', '!!!', 'format'],
    ['padded base64', `${toCursor(payload())}=`, 'format'],
    ['not JSON', Buffer.from('not json').toString('base64url'), 'format'],
    ['an array', toCursor([1]), 'format'],
    ['null', toCursor(null), 'format'],
    ['a too long one', toCursor(payload({ pad: 'x'.repeat(2048) })), 'format'],
    ['version 2', toCursor(payload({ v: 2 })), 'version'],
    ['no microseconds', toCursor(payload({ createdAt: '2026-01-05T10:11:12.123Z' })), 'position'],
    ['30 February', toCursor(payload({ createdAt: '2026-02-30T10:11:12.123456Z' })), 'position'],
    ['month 13', toCursor(payload({ createdAt: '2026-13-01T10:11:12.123456Z' })), 'position'],
    ['year 0000', toCursor(payload({ createdAt: '0000-01-01T10:11:12.123456Z' })), 'position'],
    ['an id that is not a UUID', toCursor(payload({ id: '1' })), 'position'],
    ['no query', toCursor(payload({ q: null })), 'query_mismatch'],
    ['an extra query key', toCursor(payload({ q: { ...QUERY, userId: 'u' } })), 'query_mismatch'],
  ])('rejects %s', (_name, cursor, problem) => {
    expect(rejectionOf(cursor).problem).toBe(problem);
  });

  it('answers with the same body for every cause', () => {
    const bodies = ['!!!', toCursor(payload({ v: 2 })), toCursor(payload({ id: '1' }))].map(
      (cursor) => rejectionOf(cursor).getResponse(),
    );
    bodies.push(rejectionOf(toCursor(payload()), { ...QUERY, limit: 1 }).getResponse());

    for (const body of bodies) {
      expect(body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'The cursor is invalid, start from the first page',
        code: 'invalid_cursor',
      });
    }
  });
});
