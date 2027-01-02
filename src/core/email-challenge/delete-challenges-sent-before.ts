import type { ObjectLiteral, Repository } from 'typeorm';

/**
 * Deletes up to `limit` attempts last sent before `before`, oldest first, open ones too.
 * SKIP LOCKED: an attempt being confirmed right now is left for the next run.
 */
export async function deleteChallengesSentBefore<T extends ObjectLiteral>(
  rows: Repository<T>,
  before: Date,
  limit: number,
): Promise<number> {
  // The table name comes from the entity metadata, never from input.
  const table = `"${rows.metadata.tableName}"`;
  const [, deleted] = await rows.query<[unknown[], number]>(
    `DELETE FROM ${table} WHERE "id" IN (
       SELECT "id" FROM ${table} WHERE "last_sent_at" < $1
       ORDER BY "last_sent_at" LIMIT $2 FOR UPDATE SKIP LOCKED)`,
    [before, limit],
  );
  return deleted;
}
