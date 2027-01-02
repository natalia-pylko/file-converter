import { TransformationStatus } from '../transformation-status.enum';
import { TransformationType } from '../transformation-type.enum';
import { buildHistorySql } from './build-history-sql';
import type { HistoryQuery } from './history.types';

const USER = '10000000-0000-4000-8000-000000000000';
const NONE: HistoryQuery = {
  limit: 20,
  type: null,
  sourceFormat: null,
  targetFormat: null,
  status: null,
  createdAtFrom: null,
  createdAtTo: null,
};

const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const where = (sql: string) => /WHERE (.*) ORDER BY/.exec(flat(sql))?.[1];

describe('buildHistorySql', () => {
  it('without filters is bound to the user only, newest first, limit + 1', () => {
    const { sql, params } = buildHistorySql(USER, NONE, null);

    expect(where(sql)).toBe('user_id = $1');
    expect(flat(sql)).toMatch(/ORDER BY created_at DESC, id DESC LIMIT \$2$/);
    expect(params).toEqual([USER, 21]);
  });

  it('selects only the fields of an item and the exact time of the cursor', () => {
    const { sql } = buildHistorySql(USER, NONE, null);
    const selected = /SELECT (.*) FROM transformations/.exec(flat(sql))?.[1];

    expect(selected).toBe(
      'id, type, source_format AS "sourceFormat", target_format AS "targetFormat", status, ' +
        'input_size AS "inputSize", output_size AS "outputSize", duration_ms AS "durationMs", ' +
        'error_code AS "errorCode", created_at AS "createdAt", ' +
        'storage_status AS "storageStatus", stored_file_until AS "fileUntil", ' +
        `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAtText"`,
    );
  });

  it.each([
    [{ type: TransformationType.File }, 'type = $2::transformation_type', 'file'],
    [{ sourceFormat: 'csv' }, 'source_format = $2', 'csv'],
    [{ targetFormat: 'json' }, 'target_format = $2', 'json'],
    [{ status: TransformationStatus.Error }, 'status = $2::transformation_status', 'error'],
    [
      { createdAtFrom: '2026-12-01T00:00:00.000Z' },
      'created_at >= $2::timestamptz',
      '2026-12-01T00:00:00.000Z',
    ],
    [
      { createdAtTo: '2026-12-02T00:00:00.000Z' },
      'created_at < $2::timestamptz',
      '2026-12-02T00:00:00.000Z',
    ],
  ])('adds one condition and one parameter for %j', (filter, condition, value) => {
    const { sql, params } = buildHistorySql(USER, { ...NONE, ...filter }, null);

    expect(where(sql)).toBe(`user_id = $1 AND ${condition}`);
    expect(params).toEqual([USER, value, 21]);
  });

  it('continues after a position by the (created_at, id) tuple', () => {
    const after = { createdAt: '2026-12-01T10:00:00.000123Z', id: USER };

    const { sql, params } = buildHistorySql(USER, { ...NONE, limit: 2 }, after);

    expect(where(sql)).toBe('user_id = $1 AND (created_at, id) < ($2::timestamptz, $3::uuid)');
    expect(params).toEqual([USER, after.createdAt, after.id, 3]);
  });

  it('never puts a client value into the SQL text', () => {
    const hostile = "x'; DROP TABLE transformations; --";

    const { sql, params } = buildHistorySql(
      USER,
      { ...NONE, sourceFormat: hostile, targetFormat: hostile },
      { createdAt: hostile, id: hostile },
    );

    expect(sql).not.toContain(hostile);
    expect(params.filter((param) => param === hostile)).toHaveLength(4);
  });
});
