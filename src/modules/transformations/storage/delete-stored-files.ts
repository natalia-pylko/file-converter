import { StorageStatus } from '../storage-status.enum';
import type { ResultStaging } from './result-staging';
import type { ResultStorage } from './result-storage';
import { ResultStorageUnavailableError } from './result-storage-unavailable.error';
import type { ResultStorageAudit } from './result-storage.audit';
import type { DeleteReason, StoredRow } from './result-storage.types';

/**
 * Deletes one object and reports it; false: the storage failed, the row must stay.
 * `not_found` is a success too.
 */
export async function deleteStoredFile(
  storage: ResultStorage,
  audit: ResultStorageAudit,
  reason: DeleteReason,
  row: Pick<StoredRow, 'id' | 'userId' | 'size'> & { key: string },
): Promise<boolean> {
  const startedAt = Date.now();
  const fields = { reason, userId: row.userId, transformationId: row.id, size: row.size };
  try {
    const result = await storage.delete(row.key);
    audit.deleted({ ...fields, result, durationMs: Date.now() - startedAt });
    return true;
  } catch (error) {
    if (!(error instanceof ResultStorageUnavailableError)) throw error;
    const { errorCode } = error;
    audit.deleted({ ...fields, result: 'retry', errorCode, durationMs: Date.now() - startedAt });
    return false;
  }
}

/**
 * Deletes the objects of rows about to be deleted; returns the keys that are cleared. A row whose
 * key is missing from the result must stay. A `pending` row may already have its object.
 */
export async function deleteStoredFiles(
  storage: ResultStorage,
  audit: ResultStorageAudit,
  reason: DeleteReason,
  rows: readonly StoredRow[],
): Promise<Set<string>> {
  const cleared = new Set<string>();
  for (const { key, ...row } of rows) {
    if (key !== null && (await deleteStoredFile(storage, audit, reason, { ...row, key }))) {
      cleared.add(key);
    }
  }
  return cleared;
}

/** Only for rows that are really going: a `pending` row that stays needs its copy. */
export async function removeStagedCopies(
  staging: ResultStaging,
  rows: readonly StoredRow[],
): Promise<void> {
  for (const { key, storageStatus } of rows) {
    if (key !== null && storageStatus === StorageStatus.Pending) await staging.remove(key);
  }
}
