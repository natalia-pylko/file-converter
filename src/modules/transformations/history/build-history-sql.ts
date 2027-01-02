import { utcText } from '@/core/database/utc-text';

import type { HistoryPosition, HistoryQuery } from './history.types';

/** Keyset page of one user, newest first, `limit + 1` rows; every value is a parameter. */
export function buildHistorySql(
  userId: string,
  { limit, type, sourceFormat, targetFormat, status, createdAtFrom, createdAtTo }: HistoryQuery,
  after: HistoryPosition | null,
): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const bind = (value: unknown): string => `$${params.push(value)}`;

  const where = [`user_id = ${bind(userId)}`];
  if (type !== null) where.push(`type = ${bind(type)}::transformation_type`);
  if (sourceFormat !== null) where.push(`source_format = ${bind(sourceFormat)}`);
  if (targetFormat !== null) where.push(`target_format = ${bind(targetFormat)}`);
  if (status !== null) where.push(`status = ${bind(status)}::transformation_status`);
  if (createdAtFrom !== null) where.push(`created_at >= ${bind(createdAtFrom)}::timestamptz`);
  if (createdAtTo !== null) where.push(`created_at < ${bind(createdAtTo)}::timestamptz`);
  if (after) {
    where.push(
      `(created_at, id) < (${bind(after.createdAt)}::timestamptz, ${bind(after.id)}::uuid)`,
    );
  }

  const sql = `
    SELECT id, type, source_format AS "sourceFormat", target_format AS "targetFormat", status,
           input_size AS "inputSize", output_size AS "outputSize", duration_ms AS "durationMs",
           error_code AS "errorCode", created_at AS "createdAt",
           storage_status AS "storageStatus", stored_file_until AS "fileUntil",
           ${utcText('created_at')} AS "createdAtText"
    FROM transformations
    WHERE ${where.join(' AND ')}
    ORDER BY created_at DESC, id DESC
    LIMIT ${bind(limit + 1)}`;
  return { sql, params };
}
